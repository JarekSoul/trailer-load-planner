/**
 * Delfor830
 * Lee los EDI DELFOR 830 (CSV de GM, uno por planta) y guarda, por planta + No. de parte,
 * los datos que necesita el ASN: PO, tipo de paquete, dock, STD, modelo y acumulado enviado.
 *
 * Formato: fila 1 = línea de control, fila 2 = encabezados, filas 3+ = datos.
 * Una parte repite renglones por semana de forecast; los datos del ASN son iguales en todos.
 */

import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';

export interface Delfor830Entry {
  plant: string;
  partCode: string;
  poNumber: string;
  typeOfPackage: string;
  receivingDock: string;
  deliveryLocation: string;
  packageStd?: number;
  modelYear: string;
  /** Actual_CUM_QTY: piezas acumuladas enviadas a la fecha cumDate */
  cumQty: number;
  /** yyyy-mm-dd de Actual_CUM_DespatchDate ('' si no viene) */
  cumDate: string;
}

const STORAGE_KEY = 'tlp_delfor830_v1';

const toNum = (v: string): number | undefined => {
  const n = Number(v.replace(/,/g, '').trim());
  return v.trim() !== '' && Number.isFinite(n) ? n : undefined;
};

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

const isoFromYmd = (s: string): string => {
  const d = s.replace(/\D/g, '');
  return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '';
};

/** Interpreta el texto de un 830. Devuelve un renglón por (planta, parte). */
export function parseDelfor830(text: string): Delfor830Entry[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 3) return [];
  const header = splitCsvLine(lines[1]!).map((h) => h.trim());
  const ix = (name: string) => header.indexOf(name);
  const cols = {
    plant: ix('Ship-to_Location_Identification'),
    part: ix('Part_Number'),
    po: ix('PO_Number'),
    type: ix('Type_of_Package'),
    dock: ix('Receiving_Dock_Code'),
    loc: ix('Delivery_Location_Code'),
    std: ix('QTY_Per_Package'),
    my: ix('Model_Year'),
    cum: ix('Actual_CUM_QTY'),
    cumDate: ix('Actual_CUM_DespatchDate'),
  };
  if (cols.plant < 0 || cols.part < 0) return [];
  const byKey = new Map<string, Delfor830Entry>();
  for (const line of lines.slice(2)) {
    const r = splitCsvLine(line);
    const g = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
    const plant = g(cols.plant);
    const partCode = g(cols.part);
    if (!plant || !partCode) continue;
    byKey.set(`${plant}|${partCode}`, {
      plant,
      partCode,
      poNumber: g(cols.po),
      typeOfPackage: g(cols.type),
      receivingDock: g(cols.dock),
      deliveryLocation: g(cols.loc),
      packageStd: toNum(g(cols.std)),
      modelYear: g(cols.my),
      cumQty: toNum(g(cols.cum)) ?? 0,
      cumDate: isoFromYmd(g(cols.cumDate)),
    });
  }
  return Array.from(byKey.values());
}

export function loadDelfor830(): Delfor830Entry[] {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as Delfor830Entry[]) : [];
  } catch {
    return [];
  }
}

/** Une entradas nuevas con las guardadas: gana la de fecha de acumulado más reciente. */
export function mergeDelfor830(current: Delfor830Entry[], incoming: Delfor830Entry[]): Delfor830Entry[] {
  const map = new Map(current.map((e) => [`${e.plant}|${e.partCode}`, e]));
  for (const e of incoming) {
    const k = `${e.plant}|${e.partCode}`;
    const prev = map.get(k);
    if (!prev || e.cumDate >= prev.cumDate) map.set(k, e);
  }
  return Array.from(map.values());
}

export function saveDelfor830(entries: Delfor830Entry[]): void {
  setItemOrThrow(STORAGE_KEY, JSON.stringify(entries));
}

export function find830(entries: Delfor830Entry[], plants: string[], partCode: string): Delfor830Entry | undefined {
  const p = partCode.trim();
  for (const plant of plants) {
    const hit = entries.find((e) => e.plant === plant && e.partCode === p);
    if (hit) return hit;
  }
  return undefined;
}

// ─── Acumulado del EDI diario (DELJIT) ─────────────────────────────────────────

export interface CumUpdate {
  plant: string;
  partCode: string;
  cumQty: number;
  /** yyyy-mm-dd de CUM_End_Date */
  cumDate: string;
}

/** ¿El texto es un DELJIT (el EDI diario)? */
export const isDeljit = (text: string): boolean => /^\uFEFF?\s*DELJIT/i.test(text);

/** Lee CUM_Shipped_QTY y CUM_End_Date por (planta, parte) de un DELJIT. */
export function parseDeljitCum(text: string): CumUpdate[] {
  if (!isDeljit(text)) return [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 3) return [];
  const header = splitCsvLine(lines[1]!).map((h) => h.trim());
  const ix = (n: string) => header.indexOf(n);
  const [iPlant, iPart, iCum, iEnd] = [ix('Ship_To_Identification'), ix('Part_Number'), ix('CUM_Shipped_QTY'), ix('CUM_End_Date')];
  if (iPlant < 0 || iPart < 0 || iCum < 0) return [];
  const byKey = new Map<string, CumUpdate>();
  for (const line of lines.slice(2)) {
    const r = splitCsvLine(line);
    const plant = (r[iPlant] ?? '').trim();
    const partCode = (r[iPart] ?? '').trim();
    const cumQty = toNum((r[iCum] ?? '').trim());
    if (!plant || !partCode || cumQty === undefined) continue;
    byKey.set(`${plant}|${partCode}`, { plant, partCode, cumQty, cumDate: isoFromYmd((r[iEnd] ?? '').trim()) });
  }
  return Array.from(byKey.values());
}

/** Aplica acumulados nuevos: solo si su fecha es igual o más reciente que la guardada. */
export function applyCumUpdates(current: Delfor830Entry[], updates: CumUpdate[]): Delfor830Entry[] {
  const map = new Map(current.map((e) => [`${e.plant}|${e.partCode}`, { ...e }]));
  for (const u of updates) {
    const k = `${u.plant}|${u.partCode}`;
    const prev = map.get(k);
    if (!prev) {
      map.set(k, {
        plant: u.plant, partCode: u.partCode, poNumber: '', typeOfPackage: '', receivingDock: '',
        deliveryLocation: '', modelYear: '', cumQty: u.cumQty, cumDate: u.cumDate,
      });
    } else if (u.cumDate >= prev.cumDate) {
      prev.cumQty = u.cumQty;
      prev.cumDate = u.cumDate;
    }
  }
  return Array.from(map.values());
}

/** Toma el acumulado de uno o más DELJIT (EDI diario) y lo guarda. Devuelve cuántas partes tocó. */
export function captureCumFromDeljit(texts: string[]): number {
  const updates = texts.flatMap(parseDeljitCum);
  if (updates.length === 0) return 0;
  saveDelfor830(applyCumUpdates(loadDelfor830(), updates));
  return updates.length;
}

/** Acumulado guardado de una parte en las plantas dadas (la primera que lo tenga). */
export function findCum(entries: Delfor830Entry[], plants: string[], partCode: string): { qty: number; date: string } | undefined {
  const e = find830(entries, plants, partCode);
  return e ? { qty: e.cumQty, date: e.cumDate } : undefined;
}

/**
 * Corrección manual del acumulado. Conserva fecha y demás datos del renglón; si la parte no
 * existía, la crea con la fecha dada. Un EDI con fecha igual o más nueva la vuelve a actualizar.
 */
export function setCumManual(plants: string[], partCode: string, qty: number, fallbackDate: string): Delfor830Entry[] {
  const plant = plants.find((p) => find830(loadDelfor830(), [p], partCode)) ?? plants[0];
  if (!plant) return loadDelfor830();
  const current = loadDelfor830();
  const prev = current.find((e) => e.plant === plant && e.partCode === partCode.trim());
  const date = prev?.cumDate || fallbackDate;
  const next = prev
    ? current.map((e) => (e === prev ? { ...e, cumQty: qty, cumDate: date } : e))
    : applyCumUpdates(current, [{ plant, partCode: partCode.trim(), cumQty: qty, cumDate: date }]);
  saveDelfor830(next);
  return next;
}

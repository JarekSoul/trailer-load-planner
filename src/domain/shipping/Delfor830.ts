/**
 * Delfor830
 * Lee los EDI DELFOR 830 (CSV de GM, uno por planta) y guarda, por planta + No. de parte,
 * los datos que necesita el ASN: PO, tipo de paquete, dock, STD, modelo y acumulado enviado.
 *
 * Formato: fila 1 = línea de control, fila 2 = encabezados, filas 3+ = datos.
 * Una parte repite renglones por semana de forecast; los datos del ASN son iguales en todos.
 */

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

/**
 * Une entradas nuevas con las guardadas. El acumulado (cantidad y fecha) lo manda la fecha más
 * reciente; los datos de la parte (PO, paquete, dock, STD, modelo) vienen del 830 y nunca se
 * pierden: un renglón creado solo con el acumulado del EDI diario se completa con el 830 aunque
 * el acumulado del 830 sea de una fecha anterior.
 */
export function mergeDelfor830(current: Delfor830Entry[], incoming: Delfor830Entry[]): Delfor830Entry[] {
  const map = new Map(current.map((e) => [`${e.plant}|${e.partCode}`, e]));
  for (const e of incoming) {
    const k = `${e.plant}|${e.partCode}`;
    const prev = map.get(k);
    if (!prev) {
      map.set(k, e);
      continue;
    }
    const newer = e.cumDate >= prev.cumDate;
    const base = newer ? e : prev;
    const pick = (a: string, b: string) => a || b;
    map.set(k, {
      ...base,
      poNumber: pick(e.poNumber, prev.poNumber),
      typeOfPackage: pick(e.typeOfPackage, prev.typeOfPackage),
      receivingDock: pick(e.receivingDock, prev.receivingDock),
      deliveryLocation: pick(e.deliveryLocation, prev.deliveryLocation),
      modelYear: pick(e.modelYear, prev.modelYear),
      packageStd: e.packageStd ?? prev.packageStd,
      cumQty: base.cumQty,
      cumDate: base.cumDate,
    });
  }
  return Array.from(map.values());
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

/** Acumulado guardado de una parte en las plantas dadas (la primera que lo tenga). */
export function findCum(entries: Delfor830Entry[], plants: string[], partCode: string): { qty: number; date: string } | undefined {
  const e = find830(entries, plants, partCode);
  return e ? { qty: e.cumQty, date: e.cumDate } : undefined;
}

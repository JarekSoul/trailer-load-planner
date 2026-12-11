/**
 * GmCodeListAdapter
 * Parses and stores the GM code database ("lista de codigos CS PZ LZMX")
 * and maps GM destinations to customer codes (PT000118 / PT000117) and invoice prefixes.
 *
 * Las columnas se detectan por ENCABEZADO (ver GM_CODE_LIST_COLUMNS), así que
 * agregar o mover columnas en el Excel no rompe la lectura. Layout actual:
 *   A EAS Material Code · B Customer P/Ns · C Lizhong P/Ns
 *   D Precio Unitario · E Peso neto por pallet · F Peso bruto por pallet
 *   G Destination KEY (bloque, ej. "GM SILAO") · J DESTINO (ej. "SILAO")
 *   Fila "Burton" en la col. A: abre el bloque de service parts (solo Burton lo usa)
 *   N Se llena con X no. pallets · O Se llena con X no. de piezas
 * Layout anterior (sin precio/pesos) sigue soportado.
 */

import { XLSX } from '../excel/xlsxLoader';
import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';
import type { GmCodeEntry } from '@domain/shipping/GmCodes';

// Las reglas puras viven en el dominio; se vuelven a exportar para no cambiar los imports existentes.
export * from '@domain/shipping/GmCodes';

/** Campos que se leen de la lista de códigos */
export type GmCodeListField =
  | 'easCode'
  | 'partCode'
  | 'lizhongCode'
  | 'unitPrice'
  | 'netKgPerPallet'
  | 'grossKgPerPallet'
  | 'destinationKey'
  | 'realDestination'
  | 'palletsPerTrailer'
  | 'piecesPerTrailer';

/** Índice de columna (0 = A) por campo; -1 si no existe en el archivo */
export type GmCodeListColumnMap = Record<GmCodeListField, number>;

/**
 * Mapeo de columnas de la "Lista de códigos CS PZ LZMX".
 * `match` se compara contra el encabezado normalizado (mayúsculas, sin acentos);
 * se toma la PRIMERA columna que coincida. `fallback` es la columna del layout actual.
 */
export const GM_CODE_LIST_COLUMNS: Record<
  GmCodeListField,
  { label: string; match: (h: string) => boolean; fallback: number; legacy: number }
> = {
  easCode: { label: 'EAS Material Code', match: (h) => h.includes('EAS MATERIAL'), fallback: 0, legacy: 0 },
  partCode: { label: 'Customer P/Ns', match: (h) => h.includes('CUSTOMER P/N'), fallback: 1, legacy: 1 },
  lizhongCode: { label: 'Lizhong P/Ns', match: (h) => h.includes('LIZHONG'), fallback: 2, legacy: 2 },
  unitPrice: { label: 'Precio Unitario', match: (h) => h.includes('PRECIO'), fallback: 3, legacy: -1 },
  netKgPerPallet: { label: 'Peso neto por pallet', match: (h) => h.includes('NETO'), fallback: 4, legacy: -1 },
  grossKgPerPallet: { label: 'Peso bruto por pallet', match: (h) => h.includes('BRUTO'), fallback: 5, legacy: -1 },
  destinationKey: { label: 'Destination KEY', match: (h) => h.includes('DESTINATION KEY'), fallback: 6, legacy: 3 },
  realDestination: { label: 'DESTINO', match: (h) => h === 'DESTINO', fallback: 9, legacy: 7 },
  palletsPerTrailer: { label: 'Se llena con X no. pallets', match: (h) => h.includes('PALLETS') && h.includes('LLENA'), fallback: 13, legacy: 4 },
  piecesPerTrailer: { label: 'Se llena con X no. de piezas', match: (h) => h.includes('PIEZAS') && h.includes('LLENA'), fallback: 14, legacy: 5 },
};

function normalizeHeaderCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Detecta en qué columna está cada campo a partir de la fila de encabezados. */
export function detectGmCodeListColumns(headerRow: unknown[]): GmCodeListColumnMap {
  const headers = Array.from(headerRow, (h) => normalizeHeaderCell(h));
  // Archivo viejo: sin columna de precio → posiciones del layout anterior
  const isLegacy = !headers.some((h) => GM_CODE_LIST_COLUMNS.unitPrice.match(h));
  const map = {} as GmCodeListColumnMap;
  for (const [field, def] of Object.entries(GM_CODE_LIST_COLUMNS) as Array<
    [GmCodeListField, (typeof GM_CODE_LIST_COLUMNS)[GmCodeListField]]
  >) {
    const idx = headers.findIndex((h) => h !== '' && def.match(h));
    map[field] = idx >= 0 ? idx : isLegacy ? def.legacy : def.fallback;
  }
  return map;
}

/** Número tolerante: "179.000066", 119.89, "1,234.5" → number; "??" o vacío → undefined */
function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const cleaned = String(value ?? '').replace(/[$,\s]/g, '');
  if (cleaned === '') return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

const GM_CODES_STORAGE_KEY = 'tlp_gm_codes_v1';

export function parseGmCodeListFile(fileName: string, buffer: ArrayBuffer): GmCodeEntry[] {
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const wb = isCsv
    ? XLSX.read(new TextDecoder('utf-8').decode(buffer), { type: 'string' })
    : XLSX.read(buffer, { type: 'array' });

  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error(`${fileName}: el archivo no contiene hojas`);
  }
  const ws = wb.Sheets[sheetName];
  if (!ws) {
    throw new Error(`${fileName}: hoja vacía`);
  }

  const aoa: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
  // Valores crudos para números (precio/pesos con todos sus decimales)
  const aoaRaw: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  if (aoa.length < 2) {
    throw new Error(`${fileName}: el archivo no contiene filas de datos`);
  }

  // Los encabezados pueden no estar en la fila 1 (p. ej. fila 1 = "Mexico")
  let headerIdx = 0;
  for (let i = 0; i < Math.min(aoa.length, 15); i++) {
    if ((aoa[i] as unknown[]).some((h) => normalizeHeaderCell(h).includes('EAS MATERIAL'))) {
      headerIdx = i;
      break;
    }
  }
  const cols = detectGmCodeListColumns(aoa[headerIdx] as unknown[]);
  const cell = (row: Array<string | number | undefined>, field: GmCodeListField) =>
    cols[field] >= 0 ? row[cols[field]] : undefined;
  const rawCell = (r: number, field: GmCodeListField) =>
    cols[field] >= 0 ? (aoaRaw[r] as unknown[] | undefined)?.[cols[field]] : undefined;
  const positive = (v: unknown) => {
    const n = toNumber(v);
    return n !== undefined && n > 0 ? n : undefined;
  };

  const entries: GmCodeEntry[] = [];
  let currentDestinationKey = '';
  let currentRealDestination = '';
  // Filas por encima de los encabezados pueden marcar el bloque inicial ("Mexico")
  let currentCountry: 'MX' | 'US' | undefined;
  // Bloque "Burton" (service parts): sus renglones solo aplican a Burton
  let currentBlock: 'BURTON' | undefined;
  const sectionOf = (v: unknown): 'MX' | 'US' | undefined => {
    const t = normalizeHeaderCell(v);
    if (t === 'MEXICO') return 'MX';
    if (t === 'ESTADOS UNIDOS' || t === 'EEUU' || t === 'EUA' || t === 'USA') return 'US';
    return undefined;
  };
  for (let r = 0; r < headerIdx; r++) {
    for (const c of aoa[r] as unknown[]) currentCountry = sectionOf(c) ?? currentCountry;
  }

  for (let r = headerIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] as Array<string | number | undefined>;
    const section = sectionOf(row[0]);
    if (section) {
      currentCountry = section;
      currentBlock = undefined;
    } else if (normalizeHeaderCell(row[0]) === 'BURTON' && !String(cell(row, 'partCode') ?? '').trim()) {
      currentBlock = 'BURTON';
    }
    const rawDestKey = String(cell(row, 'destinationKey') ?? '').trim();
    const rawRealDest = String(cell(row, 'realDestination') ?? '').trim();

    if (rawDestKey && !rawDestKey.includes('////')) {
      currentDestinationKey = rawDestKey;
    }
    if (rawRealDest && !rawRealDest.includes('////')) {
      currentRealDestination = rawRealDest;
    }

    const easCode = String(cell(row, 'easCode') ?? '').trim();
    const partCode = String(cell(row, 'partCode') ?? '').trim();
    const lizhongCode = String(cell(row, 'lizhongCode') ?? '').trim();

    if (!easCode || !partCode || easCode.includes('////') || partCode.includes('////')) {
      continue;
    }

    const pallets = positive(rawCell(r, 'palletsPerTrailer'));
    const pieces = positive(rawCell(r, 'piecesPerTrailer'));

    entries.push({
      easCode,
      partCode,
      lizhongCode,
      destinationKey: currentDestinationKey,
      realDestination: currentRealDestination,
      country: currentCountry,
      ...(currentBlock ? { serviceParts: currentBlock } : {}),
      palletsPerTrailer: pallets,
      piecesPerTrailer: pieces,
      piecesPerPallet: pallets && pieces ? pieces / pallets : undefined,
      unitPrice: positive(rawCell(r, 'unitPrice')),
      netKgPerPallet: positive(rawCell(r, 'netKgPerPallet')),
      grossKgPerPallet: positive(rawCell(r, 'grossKgPerPallet')),
    });
  }

  return entries;
}

export function loadGmCodeList(): GmCodeEntry[] {
  try {
    const raw = safeGetItem(GM_CODES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as GmCodeEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGmCodeList(entries: GmCodeEntry[]): void {
  setItemOrThrow(GM_CODES_STORAGE_KEY, JSON.stringify(entries));
}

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
 *   N Se llena con X no. pallets · O Se llena con X no. de piezas
 * Layout anterior (sin precio/pesos) sigue soportado.
 */

import * as XLSX from 'xlsx';
import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';

export interface GmCodeEntry {
  easCode: string;
  partCode: string;
  lizhongCode: string;
  destinationKey: string;
  realDestination: string;
  /** Bloque del archivo: "Mexico" (arriba) o "Estados unidos" (abajo). Ausente en archivos sin bloques. */
  country?: 'MX' | 'US';
  palletsPerTrailer?: number;
  piecesPerTrailer?: number;
  // ── Campos para el Resumen del día ──
  description?: string;
  piecesPerPallet?: number;
  /** Precio unitario por pieza (cambia cada mes) */
  unitPrice?: number;
  currency?: string;
  /** Peso neto (KG) por pallet */
  netKgPerPallet?: number;
  /** Peso bruto (KG) por pallet */
  grossKgPerPallet?: number;
}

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

export type GmCountry = 'MX' | 'US';
export type GmInvoicePrefix = 'GMS' | 'GMP' | 'GMM' | 'GMU';

export interface GmDestinationMapping {
  country: GmCountry;
  customerName: 'GMM' | 'GM LLC';
  customerCode: 'PT000118' | 'PT000117';
  gmCode: string;
  realDestination: string;
  invoicePrefix: GmInvoicePrefix;
  /** Group key for trailer sharing (Springhill & Factory Zero share the same truck) */
  truckGroupKey: string;
}

const GM_CODES_STORAGE_KEY = 'tlp_gm_codes_v1';

const DESTINATION_RULES: Array<{
  aliases: string[];
  mapping: GmDestinationMapping;
}> = [
  {
    aliases: ['GM SILAO', 'SILAO'],
    mapping: {
      country: 'MX',
      customerName: 'GMM',
      customerCode: 'PT000118',
      gmCode: 'GM SILAO',
      realDestination: 'SILAO',
      invoicePrefix: 'GMS',
      truckGroupKey: 'SILAO',
    },
  },
  {
    aliases: ['GM SAN LUIS P', 'GM SAN LUIS', 'SAN LUIS POTOSI', 'SAN LUIS P', 'SLP'],
    mapping: {
      country: 'MX',
      customerName: 'GMM',
      customerCode: 'PT000118',
      gmCode: 'GM SAN LUIS P',
      realDestination: 'SAN LUIS POTOSI',
      invoicePrefix: 'GMP',
      truckGroupKey: 'SAN_LUIS_POTOSI',
    },
  },
  {
    aliases: ['GM', 'RAMOS', 'RAMOS ARIZPE', 'GM RAMOS'],
    mapping: {
      country: 'MX',
      customerName: 'GMM',
      customerCode: 'PT000118',
      gmCode: 'GM',
      realDestination: 'RAMOS',
      invoicePrefix: 'GMM',
      truckGroupKey: 'RAMOS',
    },
  },
  {
    aliases: ['GM ARLINGTON', 'ARLINGTON'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM ARLINGTON',
      realDestination: 'ARLINGTON',
      invoicePrefix: 'GMU',
      truckGroupKey: 'ARLINGTON',
    },
  },
  {
    aliases: ['GM SPRINGHILL', 'SPRINGHILL', 'SPRING HILL'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM SPRINGHILL',
      realDestination: 'SPRINGHILL',
      invoicePrefix: 'GMU',
      truckGroupKey: 'SPRINGHILL_FACTORY_ZERO',
    },
  },
  {
    aliases: ['GM FACTORY ZERO', 'FACTORY ZERO'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM FACTORY ZERO',
      realDestination: 'FACTORY ZERO',
      invoicePrefix: 'GMU',
      truckGroupKey: 'SPRINGHILL_FACTORY_ZERO',
    },
  },
  {
    aliases: ['GM BURTON MI', 'GM BURTON', 'BURTON'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM BURTON MI',
      realDestination: 'BURTON',
      invoicePrefix: 'GMU',
      truckGroupKey: 'BURTON',
    },
  },
  {
    aliases: ['ORION', 'GM ORION'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'ORION',
      realDestination: 'ORION',
      invoicePrefix: 'GMU',
      truckGroupKey: 'ORION',
    },
  },
  {
    aliases: ['GM FORT WAYNE', 'FORT WAYNE', 'FORTWAYNE', 'FT WAYNE', 'GM FORTWAYNE'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM FORT WAYNE',
      realDestination: 'FORT WAYNE',
      invoicePrefix: 'GMU',
      truckGroupKey: 'FORT_WAYNE',
    },
  },
  {
    aliases: ['GM AUBURN HILLS', 'AUBURN', 'AUBURN HILLS'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM AUBURN HILLS',
      realDestination: 'AUBURN',
      invoicePrefix: 'GMU',
      truckGroupKey: 'AUBURN',
    },
  },
];

function normalizeText(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function resolveGmDestination(destinationNameOrKey: string): GmDestinationMapping {
  const norm = normalizeText(destinationNameOrKey);

  // Exact alias match first
  for (const rule of DESTINATION_RULES) {
    if (rule.aliases.includes(norm)) {
      return rule.mapping;
    }
  }

  // Substring match (excluding generic "GM" so it doesn't swallow other GM plants)
  for (const rule of DESTINATION_RULES) {
    for (const alias of rule.aliases) {
      if (alias !== 'GM' && norm.includes(alias)) {
        return rule.mapping;
      }
    }
  }

  // Default fallback (US / GMU) if unknown destination
  const upper = norm || 'GM';
  return {
    country: 'US',
    customerName: 'GM LLC',
    customerCode: 'PT000117',
    gmCode: upper.startsWith('GM') ? upper : `GM ${upper}`,
    realDestination: upper,
    invoicePrefix: 'GMU',
    truckGroupKey: upper,
  };
}

/** Todos los destinos GM conocidos (en el orden de las reglas). */
export function knownGmDestinations(): GmDestinationMapping[] {
  return DESTINATION_RULES.map((r) => r.mapping);
}

/** ¿El nombre corresponde a un destino GM conocido (sin caer al destino genérico)? */
export function isKnownGmDestination(destinationNameOrKey: string): boolean {
  const gm = resolveGmDestination(destinationNameOrKey).gmCode;
  return DESTINATION_RULES.some((r) => r.mapping.gmCode === gm);
}

/** Destinos GM (gmCode) conocidos de una ruta, en el orden de las reglas (Springhill, Factory Zero…). */
/** Posición del destino en la tabla de reglas (para ordenar destinos que comparten camión). */
export function gmDestinationOrder(gmCode: string): number {
  const i = DESTINATION_RULES.findIndex((r) => r.mapping.gmCode === gmCode);
  return i < 0 ? DESTINATION_RULES.length : i;
}

export function gmDestinationsForRoute(truckGroupKey: string): string[] {
  return DESTINATION_RULES.filter((r) => r.mapping.truckGroupKey === truckGroupKey).map((r) => r.mapping.gmCode);
}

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
    currentCountry = sectionOf(row[0]) ?? currentCountry;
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

/** Entradas de la parte que aplican al destino: si el archivo trae bloques por país, solo las de ese país. */
function entriesForDestination(
  entries: GmCodeEntry[],
  partCode: string,
  destinationNameOrKey?: string,
): GmCodeEntry[] {
  const normPart = partCode.trim().toUpperCase();
  const matches = entries.filter((e) => e.partCode.trim().toUpperCase() === normPart);
  if (!destinationNameOrKey || !matches.some((e) => e.country)) return matches;
  const country = resolveGmDestination(destinationNameOrKey).country;
  return matches.filter((e) => e.country === country);
}

export function findGmCodeEntry(
  entries: GmCodeEntry[],
  partCode: string,
  destinationNameOrKey?: string,
): GmCodeEntry | undefined {
  const matches = entriesForDestination(entries, partCode, destinationNameOrKey);
  if (matches.length === 0) return undefined;
  if (matches.length === 1 || !destinationNameOrKey) return matches[0];

  const target = resolveGmDestination(destinationNameOrKey);
  const byDest = matches.find((e) => {
    const entryDest = resolveGmDestination(e.realDestination || e.destinationKey);
    return (
      entryDest.gmCode === target.gmCode ||
      entryDest.realDestination === target.realDestination
    );
  });

  return byDest ?? matches[0];
}

/**
 * Precio unitario para parte+destino. México usa el bloque de arriba y Estados Unidos el de abajo;
 * nunca toma prestado el precio del otro país (si falta, queda sin precio).
 */
export function unitPriceFor(
  entries: GmCodeEntry[],
  partCode: string,
  destinationNameOrKey?: string,
): number | undefined {
  const entry = findGmCodeEntry(entries, partCode, destinationNameOrKey);
  if (entry?.unitPrice !== undefined) return entry.unitPrice;
  const normPart = partCode.trim().toUpperCase();
  const sectioned = entries.some((e) => e.country);
  if (sectioned) return undefined;
  return entries.find((e) => e.partCode.trim().toUpperCase() === normPart && e.unitPrice !== undefined)
    ?.unitPrice;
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

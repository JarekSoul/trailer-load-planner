/**
 * GmLabelSpecs
 * Datos para las etiquetas GM (CSV "MGOCSVFLAT"), de la hoja "Etiquetas" del Excel
 * "Lista de codigos CS PZ LZMX":
 *
 *   DESTINO | Part Number | Label_Print_Line_7 | PO Number | G/M/I | Security |
 *   Packaging Type | Package STD | Gross Weight (KG)
 *
 * DESTINO viene solo en la primera fila de cada grupo; las de abajo heredan.
 * La misma parte puede ir a varios destinos con datos distintos (PO, STD, peso),
 * por eso la búsqueda es por destino + parte.
 */

import { XLSX } from '../excel/xlsxLoader';
import { resolveGmDestination } from '@domain/shipping/GmCodes';
import { normalizeLabelHeader } from '@domain/shipping/GmLabelSpec';
import type { GmLabelSpec } from '@domain/shipping/GmLabelSpec';
export { findGmLabelSpec, normalizeLabelHeader } from '@domain/shipping/GmLabelSpec';
export type { GmLabelSpec };
import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';

const STORAGE_KEY = 'tlp_gm_label_specs_v1';

const toNum = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : undefined;
};

/** Lee la hoja "Etiquetas" (si existe) de un libro ya abierto o de un archivo. */
export function parseGmLabelSpecs(buffer: ArrayBuffer): GmLabelSpec[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames.find((n) => /etiqueta|label/i.test(n));
  if (!sheetName) return [];
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  const aoa: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  const headerIdx = aoa.findIndex((r) => r.some((c) => normalizeLabelHeader(c) === 'PART NUMBER'));
  if (headerIdx < 0) return [];
  const header = Array.from(aoa[headerIdx] ?? [], (c) => String(c ?? '').trim());
  const col = (name: string) => header.findIndex((h) => normalizeLabelHeader(h) === name);
  const iDest = col('DESTINO');
  const iPart = col('PART NUMBER');

  const out: GmLabelSpec[] = [];
  let currentDest = '';
  for (const row of aoa.slice(headerIdx + 1)) {
    const destCell = iDest >= 0 ? String(row[iDest] ?? '').trim() : '';
    if (destCell) currentDest = destCell;
    const part = String(row[iPart] ?? '').trim();
    if (!part || !currentDest) continue;
    const values: Record<string, string | number> = {};
    header.forEach((h, i) => {
      if (!h || i === iDest) return;
      const v = row[i];
      if (v === '' || v === null || v === undefined) return;
      values[h] = typeof v === 'number' ? v : String(v);
    });
    const mapping = resolveGmDestination(currentDest);
    const find = (name: string) => {
      const k = Object.keys(values).find((h) => normalizeLabelHeader(h) === name);
      return k ? values[k] : undefined;
    };
    out.push({
      destination: currentDest,
      gmCode: mapping.gmCode,
      truckGroupKey: mapping.truckGroupKey,
      partCode: part,
      values,
      poNumber: find('PO NUMBER') !== undefined ? String(find('PO NUMBER')).trim() : undefined,
      packageStd: toNum(find('PACKAGE STD')),
      grossKgPerPallet: toNum(find('GROSS WEIGHT')),
    });
  }
  return out;
}

export function loadGmLabelSpecs(): GmLabelSpec[] {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as GmLabelSpec[]) : [];
  } catch {
    return [];
  }
}

export function saveGmLabelSpecs(specs: GmLabelSpec[]): void {
  setItemOrThrow(STORAGE_KEY, JSON.stringify(specs));
}

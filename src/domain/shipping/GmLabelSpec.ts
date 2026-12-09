/** Ficha de etiqueta GM por parte + destino, y su búsqueda (lógica pura). */

import { resolveGmDestination } from './GmCodes';

export interface GmLabelSpec {
  /** Texto del destino tal cual en la hoja (SAN LUIS POTOSI, RAMOS (GM)…) */
  destination: string;
  gmCode: string;
  truckGroupKey: string;
  partCode: string;
  /** Valores por encabezado de la hoja (Label_Print_Line_7, PO Number, G/M/I, …) */
  values: Record<string, string | number>;
  poNumber?: string;
  packageStd?: number;
  grossKgPerPallet?: number;
}

export const norm = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** Normaliza un encabezado para compararlo con los del CSV: "Gross Weight (KG)" → "GROSS WEIGHT" */
export function normalizeLabelHeader(h: unknown): string {
  return norm(h)
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^A-Z0-9/]+/g, ' ')
    .trim();
}

/** Busca por destino GM exacto + parte; si no, por ruta (truckGroupKey) + parte. */
export function findGmLabelSpec(
  specs: GmLabelSpec[],
  partCode: string,
  gmDestination: string,
): GmLabelSpec | undefined {
  const p = norm(partCode);
  const m = resolveGmDestination(gmDestination);
  const same = specs.filter((s) => norm(s.partCode) === p);
  return (
    same.find((s) => norm(s.gmCode) === norm(m.gmCode)) ??
    same.find((s) => s.truckGroupKey === m.truckGroupKey)
  );
}

/**
 * PackingListGenerator
 * Genera los PL (packing list) automáticamente a partir del template del destino
 * y del Plan del Día GM guardado.
 *
 * Reglas:
 *  - Un PL por trailer = un PL por No. de envío (invoiceNo, p. ej. GMS261123).
 *    Si un trailer lleva varios números de parte, van en la misma hoja (una fila por parte).
 *  - Solo se tocan estas celdas (PL_MAP); todo lo demás del template queda igual:
 *      N4  fecha de generación (dd/mm/aa, se conserva el formato del template)
 *      N5  No. de envío
 *      Fila 20 en adelante (la 19 es el encabezado), una fila por parte:
 *        A tarimas · B "PALLET" · C:H "parte (lizhong)" · I piezas por tarima · J:K "Pcs"
 *        L KG neto total · M "KG" · N KG bruto total · O "KG"
 *  - Si hay más partes que filas de datos en el template, se insertan filas copiando el
 *    estilo, alto y celdas combinadas de la fila 20; todo lo de abajo (EN TOTAL, medidas,
 *    firma y la línea dibujada de firma) se recorre hacia abajo.
 *  - La fila "EN TOTAL" pasa a sumar todas las filas de datos.
 *
 * Se edita el XML del .xlsx directamente (JSZip) en lugar de reescribirlo con ExcelJS,
 * porque ExcelJS pierde las formas dibujadas (la línea de firma) y otros detalles.
 */

import type { GmDailyPlanRow } from '../edi/GmDailyPlanExporter';
import type { GmCodeEntry } from '../edi/GmCodeListAdapter';
import { resolveGmDestination } from '../edi/GmCodeListAdapter';
import { buildGmDailySummary } from '../edi/GmDailySummary';
import { docFileName } from './DocFileNames';
import { fillSheetTemplate } from './XlsxTemplateEngine';

export { excelDateSerial } from './XlsxTemplateEngine';

// ─── Mapeo de celdas ───────────────────────────────────────────────────────────

export const PL_MAP = {
  sheetIndex: 0,
  dateCell: 'N4',
  shipmentCell: 'N5',
  /** Primera fila de datos (la 19 es el encabezado Package / Descriptions / …) */
  firstDataRow: 20,
  /** Texto de la fila de totales; si no se encuentra se asume la fila siguiente a los datos */
  totalsLabel: 'EN TOTAL',
  columns: {
    pallets: 'A',
    palletLabel: 'B',
    description: 'C',
    piecesPerPallet: 'I',
    piecesLabel: 'J',
    netKg: 'L',
    netLabel: 'M',
    grossKg: 'N',
    grossLabel: 'O',
  },
  labels: { pallet: 'PALLET', pieces: 'Pcs', kg: 'KG' },
  /** Celdas combinadas de cada fila de datos (se imponen aunque el template traiga otras) */
  dataMerges: [
    ['C', 'H'],
    ['J', 'K'],
  ],
} as const;

// ─── Modelo ────────────────────────────────────────────────────────────────────

export interface PackingListLine {
  /** Destino GM de este renglón (Springhill y Factory Zero comparten trailer) */
  gmDestination?: string;
  partCode: string;
  easCode: string;
  lizhongCode: string;
  pieces: number;
  pallets: number | null;
  piecesPerPallet: number | null;
  netKg: number | null;
  grossKg: number | null;
  unitPrice: number | null;
  /** Importe = precio × piezas */
  amount: number | null;
}

export interface PackingListDoc {
  invoiceNo: string;
  /** Destinos GM que van en el trailer (Springhill + Factory Zero comparten) */
  destinations: string[];
  lines: PackingListLine[];
  /** Partes a las que les falta tarimas o pesos en la lista de códigos */
  missingData: string[];
  /** Partes sin precio unitario en la lista de códigos */
  missingPrice?: string[];
}

export interface BuildPackingListsInput {
  rows: GmDailyPlanRow[];
  gmCodes: GmCodeEntry[];
  catalogPiecesPerPallet?: Record<string, number>;
  /** Si se da, solo trailers que llevan algo para este destino (nombre GM del destino) */
  destination?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const normDest = (s: string) => s.trim().toUpperCase();

function sameDestination(a: string, b: string): boolean {
  if (normDest(a) === normDest(b)) return true;
  return normDest(resolveGmDestination(a).gmCode) === normDest(resolveGmDestination(b).gmCode);
}

/** Agrupa el plan en un PL por No. de envío; une renglones de la misma parte. */
export function buildPackingLists(input: BuildPackingListsInput): PackingListDoc[] {
  const { rows, gmCodes, catalogPiecesPerPallet, destination } = input;
  const valid = rows.filter((r) => r.invoiceNo && r.pieces > 0);

  const invoices = destination
    ? new Set(valid.filter((r) => sameDestination(r.gmDestination, destination)).map((r) => r.invoiceNo))
    : new Set(valid.map((r) => r.invoiceNo));

  const summary = buildGmDailySummary({
    date: '',
    rows: valid.filter((r) => invoices.has(r.invoiceNo)),
    gmCodes,
    catalogPiecesPerPallet,
  });

  const docs = new Map<string, PackingListDoc>();
  for (const dest of summary.destinations) {
    for (const l of dest.lines) {
      let doc = docs.get(l.invoiceNo);
      if (!doc) {
        doc = { invoiceNo: l.invoiceNo, destinations: [], lines: [], missingData: [] };
        docs.set(l.invoiceNo, doc);
      }
      if (!doc.destinations.includes(dest.gmDestination)) doc.destinations.push(dest.gmDestination);

      const existing = doc.lines.find(
        (x) => x.partCode.trim().toUpperCase() === l.partCode.trim().toUpperCase(),
      );
      if (existing) {
        existing.pieces += l.pieces;
        existing.pallets = existing.pallets !== null && l.pallets !== null ? existing.pallets + l.pallets : null;
        existing.netKg = existing.netKg !== null && l.netKg !== null ? round2(existing.netKg + l.netKg) : null;
        existing.grossKg =
          existing.grossKg !== null && l.grossKg !== null ? round2(existing.grossKg + l.grossKg) : null;
        existing.amount =
          existing.amount !== null && l.amount !== null ? round2(existing.amount + l.amount) : null;
      } else {
        doc.lines.push({
          gmDestination: dest.gmDestination,
          partCode: l.partCode,
          easCode: l.easCode,
          lizhongCode: l.lizhongCode,
          pieces: l.pieces,
          pallets: l.pallets,
          piecesPerPallet: l.piecesPerPallet,
          netKg: l.netKg,
          grossKg: l.grossKg,
          unitPrice: l.unitPrice,
          amount: l.amount,
        });
      }
    }
  }

  const result = Array.from(docs.values());
  for (const d of result) {
    d.missingData = d.lines
      .filter((l) => l.pallets === null || l.netKg === null || l.grossKg === null)
      .map((l) => l.partCode);
    d.missingPrice = d.lines.filter((l) => l.unitPrice === null).map((l) => l.partCode);
  }
  return result.sort((a, b) => a.invoiceNo.localeCompare(b.invoiceNo));
}

/**
 * Piezas por tarima que se imprimen: si la parte va en una sola tarima, son las piezas reales
 * (5 piezas en 1 tarima → 5, no el estándar de 32); si no, el estándar de la tarima.
 */
export function shownPiecesPerPallet(line: Pick<PackingListLine, 'pieces' | 'pallets' | 'piecesPerPallet'>): number | null {
  if (line.pallets === 1 && line.pieces > 0) return round2(line.pieces);
  return line.piecesPerPallet !== null ? round2(line.piecesPerPallet) : null;
}

/** "26456296 (10071-1775)"; sin Lizhong queda solo la parte. */
export function plDescription(line: Pick<PackingListLine, 'partCode' | 'lizhongCode'>): string {
  const liz = line.lizhongCode?.trim();
  return liz ? `${line.partCode.trim()} (${liz})` : line.partCode.trim();
}

// ─── Llenado del template (PL sin etiquetas: mapeo fijo PL_MAP) ────────────────

export interface FillResult {
  bytes: Uint8Array;
  rowsWritten: number;
  totalsRow: number;
}

export async function fillPackingListTemplate(
  template: ArrayBuffer | Uint8Array,
  doc: PackingListDoc,
  generatedAt: Date = new Date(),
): Promise<FillResult> {
  const C = PL_MAP.columns;
  const res = await fillSheetTemplate(template, {
    sheetIndex: PL_MAP.sheetIndex,
    dataRow: PL_MAP.firstDataRow,
    dataMerges: PL_MAP.dataMerges,
    clearUnassigned: true,
    cells: {
      [PL_MAP.dateCell]: { date: generatedAt },
      [PL_MAP.shipmentCell]: doc.invoiceNo,
    },
    lines: doc.lines.map((line) => ({
      [C.pallets]: line.pallets,
      [C.palletLabel]: PL_MAP.labels.pallet,
      [C.description]: plDescription(line),
      [C.piecesPerPallet]: shownPiecesPerPallet(line),
      [C.piecesLabel]: PL_MAP.labels.pieces,
      [C.netKg]: line.netKg,
      [C.netLabel]: PL_MAP.labels.kg,
      [C.grossKg]: line.grossKg,
      [C.grossLabel]: PL_MAP.labels.kg,
    })),
  });
  return { bytes: res.bytes, rowsWritten: Math.max(1, doc.lines.length), totalsRow: res.footerRow };
}

/** Nombre del PL generado: "GMS261123 PL.xlsx" */
export function packingListFileName(invoiceNo: string, templateName?: string | null): string {
  return docFileName('pl', invoiceNo, templateName);
}


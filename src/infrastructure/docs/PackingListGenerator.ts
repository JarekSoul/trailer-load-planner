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

export * from '@domain/shipping/PackingList';
import { plDescription, shownPiecesPerPallet, type PackingListDoc } from '@domain/shipping/PackingList';
import { expandPackagingLines } from '@domain/shipping/DocTags';

// ─── Llenado del template (PL sin etiquetas: mapeo fijo PL_MAP) ────────────────

export interface FillResult {
  bytes: Uint8Array;
  rowsWritten: number;
  totalsRow: number;
}

export async function fillPackingListTemplate(
  template: ArrayBuffer | Uint8Array,
  rawDoc: PackingListDoc,
  generatedAt: Date = new Date(),
): Promise<FillResult> {
  const doc = expandPackagingLines(rawDoc); // una fila por tipo de tarima (envío exacto)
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


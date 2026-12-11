/**
 * GmDailyPlanExporter
 * Generates the GM Daily Plan Excel workbook ("Template para el plan del dia")
 * starting data at row 3 (index 2) from EDI orders + CS PZ LZMX code database.
 *
 * Columns (A..K):
 *   A (0): S/N (1, 2, 3...)
 *   B (1): Customer (GMM for MX / GM LLC for US)
 *   C (2): EAS Customer Code (PT000118 MX / PT000117 US)
 *   D (3): EAS Material Code
 *   E (4): Customer P/Ns (Part Number)
 *   F (5): Lizhong P/Ns
 *   G (6): Qty PCS
 *   H (7): Delivery date (DD/MM/YYYY)
 *   I (8): 53' Trailer (1 per truck)
 *   J (9): Destination (GM...)
 *   K (10): LZMX INV NO. (GMS/GMP/GMM/GMU + YYMM + seq)
 */

import type ExcelJS from 'exceljs';

/** exceljs pesa ~1 MB: se carga solo cuando de verdad se genera un Excel (no al abrir la app). */
const loadExcelJs = async () => (await import('exceljs')).default;
import type { EdiOrder } from './EdiCsvAdapter';
import { rulePiecesPerPallet, ruleTruckCapacity, shipmentPrecision } from './GmShippingRules';
import {
  findGmCodeEntry,
  gmDestinationOrder,
  resolveGmDestination,
  type GmCodeEntry,
  type GmInvoicePrefix,
} from './GmCodeListAdapter';
import { safeGetItem, safeRemoveItem, setItemOrThrow } from '../storage/WorkStatePersistence';
import type { GmDailyPlanRow } from '@domain/shipping/GmDailyPlanRow';
import { describeSplits, findPackagingException, splitsPieces, type PackagingException } from '@domain/shipping/PackagingException';

export interface GmInvoiceCounters {
  GMS: number;
  GMP: number;
  GMM: number;
  GMU: number;
}

export interface GmDailyPlanInput {
  orders: EdiOrder[];
  gmCodes: GmCodeEntry[];
  /** Delivery date in "YYYY-MM-DD" format */
  deliveryDate: string;
  counters: GmInvoiceCounters;
  /** Optional map of partCode -> piecesPerFullTrailer from catalog */
  partCapacities?: Record<string, number>;
  /** Optional uploaded template .xlsx/.xlsm buffer to fill in-place from row 3 */
  templateBuffer?: ArrayBuffer;
  /** Excepciones de empaque de un solo uso (se aplican solo a su fecha y camión). */
  exceptions?: PackagingException[];
}

export type { GmDailyPlanRow };

const GM_TEMPLATE_STORAGE_KEY = 'tlp_gm_plan_template_v1';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function saveGmPlanTemplate(buffer: ArrayBuffer): void {
  setItemOrThrow(GM_TEMPLATE_STORAGE_KEY, arrayBufferToBase64(buffer));
}

export function loadGmPlanTemplate(): ArrayBuffer | null {
  try {
    const raw = safeGetItem(GM_TEMPLATE_STORAGE_KEY);
    return raw ? base64ToArrayBuffer(raw) : null;
  } catch {
    return null;
  }
}

export function clearGmPlanTemplate(): void {
  safeRemoveItem(GM_TEMPLATE_STORAGE_KEY);
}

export function formatDeliveryDateDmy(deliveryDateIso: string): string {
  const parts = deliveryDateIso.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return deliveryDateIso;
}

export function formatInvoiceNumber(
  prefix: GmInvoicePrefix,
  deliveryDateIso: string,
  seq: number,
): string {
  // deliveryDateIso: "YYYY-MM-DD" -> YYMM = "2611"
  const clean = deliveryDateIso.replace(/-/g, '');
  const yymm = clean.length >= 6 ? clean.slice(2, 6) : '2611';
  const seqStr = seq < 10 ? String(seq).padStart(2, '0') : String(seq);
  return `${prefix}${yymm}${seqStr}`;
}

export function buildGmDailyPlanRows(input: GmDailyPlanInput): {
  rows: GmDailyPlanRow[];
  missingCodes: string[];
  nextCounters: GmInvoiceCounters;
} {
  const { orders, gmCodes, deliveryDate, counters, partCapacities, exceptions = [] } = input;
  const missingCodes: string[] = [];

  // Enrich orders with destination mapping & GM code entry
  const enriched = orders.map((order) => {
    const dest = resolveGmDestination(order.destinationName);
    const codeEntry = findGmCodeEntry(gmCodes, order.partCode, order.destinationName);
    if (!codeEntry && !missingCodes.includes(order.partCode)) {
      missingCodes.push(order.partCode);
    }
    // Reglas del destino (camión completo) → catálogo → lista de códigos
    const capacity =
      ruleTruckCapacity(order.partCode, order.destinationName) ??
      partCapacities?.[order.partCode] ??
      codeEntry?.piecesPerTrailer ??
      0;
    return { order, dest, codeEntry, capacity };
  });

  enriched.sort((a, b) => {
    if (a.dest.country !== b.dest.country) {
      return a.dest.country === 'MX' ? -1 : 1;
    }
    if (a.dest.truckGroupKey !== b.dest.truckGroupKey) {
      return a.dest.truckGroupKey.localeCompare(b.dest.truckGroupKey);
    }
    // Destinos que comparten camión (Springhill + Factory Zero): primero uno y luego el otro
    if (a.dest.gmCode !== b.dest.gmCode) {
      return gmDestinationOrder(a.dest.gmCode) - gmDestinationOrder(b.dest.gmCode);
    }
    return a.order.partCode.localeCompare(b.order.partCode);
  });

  const workingCounters: GmInvoiceCounters = { ...counters };
  // Camiones compartidos (SPRINGHILL + FACTORY ZERO): comparten camión y trailer, pero cada destino
  // es un envío distinto con su propio consecutivo.
  const sharedGroupInvoice = new Map<string, string>();
  const sharedGroupHasTrailer = new Set<string>();
  const rows: GmDailyPlanRow[] = [];
  // Camión de cada parte+destino a lo largo de todas las órdenes (así lo cuenta también el panel de excepciones)
  const truckCount = new Map<string, number>();

  for (const { order, dest, codeEntry, capacity } of enriched) {
    // Split into full-truck chunks when capacity > 0 and pieces > capacity
    const chunks: number[] = [];
    if (capacity > 0 && order.pieces > capacity) {
      let remaining = order.pieces;
      while (remaining > 0) {
        const chunk = Math.min(capacity, remaining);
        chunks.push(chunk);
        remaining -= chunk;
      }
    } else {
      chunks.push(order.pieces);
    }

    chunks.forEach((chunkPieces, chunkIdx) => {
      const isFullDedicatedTruck = chunks.length > 1 || (capacity > 0 && chunkPieces >= capacity);
      let invoiceNo: string;
      let trailerQty: number | '' = '';

      if (isFullDedicatedTruck) {
        // Each full truck gets its own consecutive service number & trailer = 1
        invoiceNo = formatInvoiceNumber(
          dest.invoicePrefix,
          deliveryDate,
          workingCounters[dest.invoicePrefix],
        );
        workingCounters[dest.invoicePrefix] += 1;
        trailerQty = 1;
      } else {
        // Carga parcial / mixta: un consecutivo por destino; el camión (trailer) se comparte por truckGroupKey
        const existingInv = sharedGroupInvoice.get(dest.gmCode);
        if (existingInv) {
          invoiceNo = existingInv;
        } else {
          invoiceNo = formatInvoiceNumber(
            dest.invoicePrefix,
            deliveryDate,
            workingCounters[dest.invoicePrefix],
          );
          sharedGroupInvoice.set(dest.gmCode, invoiceNo);
          workingCounters[dest.invoicePrefix] += 1;
        }

        if (!sharedGroupHasTrailer.has(dest.truckGroupKey)) {
          trailerQty = 1;
          sharedGroupHasTrailer.add(dest.truckGroupKey);
        }
      }

      const truckKey = `${order.partCode.trim().toUpperCase()}|${dest.gmCode.trim().toUpperCase()}`;
      const truckIndex = truckCount.get(truckKey) ?? 0;
      truckCount.set(truckKey, truckIndex + 1);
      const ex = findPackagingException(exceptions, deliveryDate, order.partCode, dest.gmCode, truckIndex);
      // Springhill: solo pallets completos; nunca de menos y a lo más un pallet de más (70 con 18 → 72).
      const palletStd = rulePiecesPerPallet(order.partCode, order.destinationName);
      const roundedUp =
        !ex && palletStd && Number.isInteger(palletStd) && shipmentPrecision(dest.gmCode) === 'roundUp' && chunkPieces % palletStd !== 0
          ? Math.ceil(chunkPieces / palletStd) * palletStd
          : null;
      rows.push({
        sn: rows.length + 1,
        customer: dest.customerName,
        easCustomerCode: dest.customerCode,
        easCode: codeEntry?.easCode ?? '',
        partCode: order.partCode,
        lizhongCode: codeEntry?.lizhongCode ?? '',
        pieces: ex ? splitsPieces(ex.splits) : (roundedUp ?? chunkPieces),
        deliveryDate: formatDeliveryDateDmy(deliveryDate),
        trailerQty,
        gmDestination: dest.gmCode,
        invoiceNo,
        truckGroupKey: `${dest.truckGroupKey}#${chunkIdx}`,
        ...(ex ? { packaging: ex.splits, plannedPieces: chunkPieces } : {}),
        ...(roundedUp && palletStd ? { packaging: [{ pallets: roundedUp / palletStd, piecesPerPallet: palletStd }], plannedPieces: chunkPieces, roundedUp: true } : {}),
      });
    });
  }

  return { rows, missingCodes, nextCounters: workingCounters };
}

/** Nota de Remark: "Excepción de empaque: 42×30 (plan 1400, faltan 140)" */
function packagingRemark(r: GmDailyPlanRow): string {
  if (r.roundedUp) return `Pallets completos: pedido ${r.plannedPieces}, se envían ${r.pieces} (${r.pieces - (r.plannedPieces ?? r.pieces)} de más)`;
  const planned = r.plannedPieces ?? r.pieces;
  const gap = planned - r.pieces;
  const tail = gap > 0 ? `plan ${planned}, faltan ${gap}` : gap < 0 ? `plan ${planned}, de más ${-gap}` : `plan ${planned}`;
  return `Excepción de empaque: ${describeSplits(r.packaging ?? [])} (${tail})`;
}

const TEMPLATE_HEADERS = [
  '序号\nS/N',
  '客户\nCustomer',
  'EAS Customer Code',
  'EAS物料编码\nEAS Material Code',
  'PN客户部件号\nCustomer P/Ns',
  '产品\nLizhong P/Ns',
  '数量Qty\nPCS',
  '发货日期\n Delivery date',
  '箱量Qty\n53‘ Trailer',
  '目的地\nDestination',
  'LZMX INV NO.',
  '装箱地点\nLoading Dock',
  '进厂顺序\nFactory Entry Orders',
  '集装箱号\nCTN NO.',
  '封号\nSEAL NO.',
  'TARE/KGS',
  'EVALUATION',
  '预计到厂时间\nEstimate arrival time',
  '实际到厂时间\nAutual arrival time',
  '实际离开时间\nActual leaving time',
  '货柜等待时长\nCTN Waiting Time\n=T-S',
  '提柜车队\nTransport company',
  '货代 \nSupplier',
  '销售/调拨出库\nSS/TOW ',
  'Remark',
];

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

async function buildStyledFallbackWorkbook(): Promise<ExcelJS.Workbook> {
  const Excel = await loadExcelJs();
  const wb = new Excel.Workbook();
  const ws = wb.addWorksheet('Hoja1');

  const widths = [6, 10, 14, 15, 14, 14, 10, 13, 10, 16, 14, 12, 14, 12, 12, 10, 12, 16, 16, 16, 16, 16, 12, 14, 14];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const titleRow = ws.getRow(1);
  titleRow.height = 22;
  const titleCell = titleRow.getCell(11);
  titleCell.value = 'LOAD PLAN';
  titleCell.font = { name: 'Calibri', size: 12, bold: true };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };

  const headerRow = ws.getRow(2);
  headerRow.height = 42;
  TEMPLATE_HEADERS.forEach((title, idx) => {
    const col = idx + 1;
    const cell = headerRow.getCell(col);
    cell.value = title;
    cell.font = { name: 'Calibri', size: 10, bold: true };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;

    if (col === 12) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF70AD47' } };
    } else if (col >= 17 && col <= 22) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    }
  });

  for (let r = 3; r <= 20; r++) {
    const row = ws.getRow(r);
    row.height = 20;
    for (let c = 1; c <= TEMPLATE_HEADERS.length; c++) {
      const cell = row.getCell(c);
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.font = { name: 'Calibri', size: 10 };
    }
  }

  return wb;
}

export async function exportGmDailyPlanWorkbookBlob(input: GmDailyPlanInput): Promise<{
  blob: Blob;
  rows: GmDailyPlanRow[];
  missingCodes: string[];
  nextCounters: GmInvoiceCounters;
}> {
  const { rows, missingCodes, nextCounters } = buildGmDailyPlanRows(input);
  const blob = await writeGmDailyPlanRowsToBlob(rows, input.templateBuffer);
  return { blob, rows, missingCodes, nextCounters };
}

/**
 * Celdas combinadas del plan: Delivery y Trailer (H, I) por camión; Destination y LZMX INV NO. (J, K) por envío.
 * Un camión empieza en una fila con trailerQty y sigue con las filas sin trailerQty; un envío es una racha
 * seguida del mismo número de envío.
 */
export function planMergeRanges(rows: GmDailyPlanRow[]): { cols: [number, number]; from: number; to: number }[] {
  const out: { cols: [number, number]; from: number; to: number }[] = [];
  const add = (cols: [number, number], from: number, to: number) => {
    if (to > from) out.push({ cols, from, to });
  };
  let truckStart = 0;
  rows.forEach((r, i) => {
    if (i > 0 && r.trailerQty !== '') {
      add([8, 9], 3 + truckStart, 3 + i - 1);
      truckStart = i;
    }
  });
  if (rows.length) add([8, 9], 3 + truckStart, 3 + rows.length - 1);
  let invStart = 0;
  rows.forEach((r, i) => {
    if (i > 0 && r.invoiceNo !== rows[i - 1]!.invoiceNo) {
      add([10, 11], 3 + invStart, 3 + i - 1);
      invStart = i;
    }
  });
  if (rows.length) add([10, 11], 3 + invStart, 3 + rows.length - 1);
  return out;
}

function mergePlanRuns(ws: ExcelJS.Worksheet, rows: GmDailyPlanRow[]): void {
  for (const m of planMergeRanges(rows)) {
    for (let c = m.cols[0]; c <= m.cols[1]; c++) {
      for (let r = m.from; r <= m.to; r++) {
        const cell = ws.getRow(r).getCell(c);
        cell.border = THIN_BORDER;
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        if (r > m.from) cell.value = null;
      }
      ws.mergeCells(m.from, c, m.to, c);
    }
  }
}

/**
 * Escribe filas ya calculadas en el template (o en el libro de respaldo).
 * Se usa también para volver a descargar un plan guardado exactamente como estaba.
 */
export async function writeGmDailyPlanRowsToBlob(
  rows: GmDailyPlanRow[],
  templateBuffer?: ArrayBuffer | null,
): Promise<Blob> {
  const templateBuf = templateBuffer ?? loadGmPlanTemplate();

  let wb: ExcelJS.Workbook;
  if (templateBuf) {
    const Excel = await loadExcelJs();
    wb = new Excel.Workbook();
    await wb.xlsx.load(templateBuf);
  } else {
    wb = await buildStyledFallbackWorkbook();
  }

  const ws = wb.worksheets[0];
  if (!ws) {
    throw new Error('El template cargado no contiene hojas válidas.');
  }

  // Quita combinaciones previas del template en H..K (se vuelven a hacer según los envíos)
  for (let r = 3; r <= Math.max(ws.rowCount, 2 + rows.length); r++) {
    for (let c = 8; c <= 11; c++) {
      const cell = ws.getRow(r).getCell(c);
      if (cell.isMerged) ws.unMergeCells(cell.address);
    }
  }

  // Clear existing sample values in columns A..K (1..11) from row 3 onwards while preserving styles
  const maxExistingRow = Math.max(ws.rowCount, 2 + rows.length);
  for (let r = 3; r <= maxExistingRow; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= 11; c++) {
      row.getCell(c).value = null;
    }
  }

  // Fill columns A(1)..K(11) starting at row 3, preserving all template cell styles
  const templateSampleRow = ws.getRow(3);
  rows.forEach((r, idx) => {
    const rowNum = 3 + idx;
    const row = ws.getRow(rowNum);

    // If writing beyond the pre-formatted template rows, copy row 3 style
    if (rowNum > 3) {
      for (let c = 1; c <= TEMPLATE_HEADERS.length; c++) {
        const targetCell = row.getCell(c);
        const sampleCell = templateSampleRow.getCell(c);
        if (!targetCell.border && sampleCell.border) {
          targetCell.border = sampleCell.border;
        }
        if (!targetCell.alignment && sampleCell.alignment) {
          targetCell.alignment = sampleCell.alignment;
        }
        if (!targetCell.font && sampleCell.font) {
          targetCell.font = sampleCell.font;
        }
      }
    }

    row.getCell(1).value = r.sn;
    row.getCell(2).value = r.customer;
    row.getCell(3).value = r.easCustomerCode;
    row.getCell(4).value = r.easCode || null;
    row.getCell(5).value = r.partCode;
    row.getCell(6).value = r.lizhongCode || null;
    row.getCell(7).value = r.pieces;
    row.getCell(8).value = r.deliveryDate;
    row.getCell(9).value = r.trailerQty === '' ? null : r.trailerQty;
    row.getCell(10).value = r.gmDestination;
    row.getCell(11).value = r.invoiceNo;
    if (r.packaging?.length) row.getCell(25).value = packagingRemark(r);
  });

  mergePlanRuns(ws, rows);

  const out = await wb.xlsx.writeBuffer();
  return new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * GmDailySummary
 * Arma el "Resumen del día" a partir de las filas del Plan del Día GM guardado
 * (plan descargado = plan guardado), agrupado por destino.
 *
 * Datos por línea: No. parte, EAS, Lizhong, piezas, tarimas, precio, importe,
 * KG neto, KG bruto, código de destino, consecutivo (factura) y trailers.
 *
 * Precio unitario y pesos por pallet salen de la "Lista de códigos CS PZ LZMX"
 * (cols. D, E, F). Si al renglón del destino le falta un dato, se toma de otro
 * renglón con el mismo No. de parte. Si no existe en ninguno, queda en null y el
 * resumen marca qué partes no lo tienen.
 *
 * Pesos:
 *   KG neto  = neto por pallet × (piezas ÷ piezas por pallet)   → proporcional a piezas
 *   KG bruto = KG neto + (bruto − neto por pallet) × tarimas     → tara completa por tarima
 * Con tarimas completas es exactamente pallets × peso por pallet.
 */

import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from './GmDailyPlanExporter';
import { findGmCodeEntry, resolveGmDestination, unitPriceFor, type GmCodeEntry } from './GmCodeListAdapter';
import { rulePiecesPerPallet } from './GmShippingRules';

export interface SummaryLine {
  partCode: string;
  easCode: string;
  lizhongCode: string;
  description: string;
  pieces: number;
  piecesPerPallet: number | null;
  pallets: number | null;
  unitPrice: number | null;
  netKgPerPallet: number | null;
  grossKgPerPallet: number | null;
  amount: number | null;
  netKg: number | null;
  grossKg: number | null;
  invoiceNo: string;
  trailerQty: number;
}

export interface SummaryTotals {
  pieces: number;
  pallets: number;
  amount: number;
  netKg: number;
  grossKg: number;
  trailers: number;
  /** Líneas sin dato (el total de ese campo es parcial) */
  missingPallets: number;
  missingPrice: number;
  missingNetKg: number;
  missingGrossKg: number;
}

export interface DestinationSummary {
  gmDestination: string;
  realDestination: string;
  country: 'MX' | 'US';
  customer: string;
  customerCode: string;
  invoicePrefix: string;
  invoices: string[];
  lines: SummaryLine[];
  totals: SummaryTotals;
}

export interface DailySummary {
  date: string;
  destinations: DestinationSummary[];
  totals: SummaryTotals;
  /** Partes a las que les falta algún dato en la lista de códigos */
  partsMissingData: string[];
}

export interface DailySummaryInput {
  date: string;
  rows: GmDailyPlanRow[];
  gmCodes: GmCodeEntry[];
  /** Piezas por tarima según Reglas de llenado del catálogo, por No. parte */
  catalogPiecesPerPallet?: Record<string, number>;
}

function emptyTotals(): SummaryTotals {
  return {
    pieces: 0,
    pallets: 0,
    amount: 0,
    netKg: 0,
    grossKg: 0,
    trailers: 0,
    missingPallets: 0,
    missingPrice: 0,
    missingNetKg: 0,
    missingGrossKg: 0,
  };
}

function addLine(t: SummaryTotals, l: SummaryLine): void {
  t.pieces += l.pieces;
  t.trailers += l.trailerQty;
  if (l.pallets === null) t.missingPallets++;
  else t.pallets += l.pallets;
  if (l.amount === null) t.missingPrice++;
  else t.amount += l.amount;
  if (l.netKg === null) t.missingNetKg++;
  else t.netKg += l.netKg;
  if (l.grossKg === null) t.missingGrossKg++;
  else t.grossKg += l.grossKg;
}

function mergeTotals(into: SummaryTotals, from: SummaryTotals): void {
  for (const k of Object.keys(into) as (keyof SummaryTotals)[]) into[k] += from[k];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Primer valor definido de `pick` entre la entrada del destino y las demás de la misma parte */
function pickWithFallback<T>(
  entry: GmCodeEntry | undefined,
  samePart: GmCodeEntry[],
  pick: (e: GmCodeEntry) => T | undefined,
): T | undefined {
  if (entry) {
    const v = pick(entry);
    if (v !== undefined && v !== null) return v;
  }
  for (const e of samePart) {
    const v = pick(e);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

function piecesPerPalletFor(
  partCode: string,
  entry: GmCodeEntry | undefined,
  catalog: Record<string, number> | undefined,
): number | null {
  const candidates = [
    entry?.piecesPerPallet,
    catalog?.[partCode],
    entry?.piecesPerTrailer && entry?.palletsPerTrailer
      ? entry.piecesPerTrailer / entry.palletsPerTrailer
      : undefined,
  ];
  for (const c of candidates) {
    if (c && Number.isFinite(c) && c > 0) return c;
  }
  return null;
}

export function buildGmDailySummary(input: DailySummaryInput): DailySummary {
  const { date, rows, gmCodes, catalogPiecesPerPallet } = input;
  const byDest = new Map<string, DestinationSummary>();
  const missing = new Set<string>();

  for (const r of rows) {
    const map = resolveGmDestination(r.gmDestination);
    const key = r.gmDestination || map.gmCode;
    let dest = byDest.get(key);
    if (!dest) {
      dest = {
        gmDestination: key,
        realDestination: map.realDestination,
        country: map.country,
        customer: r.customer,
        customerCode: r.easCustomerCode,
        invoicePrefix: map.invoicePrefix,
        invoices: [],
        lines: [],
        totals: emptyTotals(),
      };
      byDest.set(key, dest);
    }

    const entry = findGmCodeEntry(gmCodes, r.partCode, r.gmDestination);
    const normPart = r.partCode.trim().toUpperCase();
    const samePart = gmCodes.filter((e) => e !== entry && (!entry?.country || e.country === entry.country) && e.partCode.trim().toUpperCase() === normPart);
    // Prioridad: reglas del destino → lista de códigos → catálogo → otras entradas de la parte
    const ppp =
      rulePiecesPerPallet(r.partCode, r.gmDestination) ??
      piecesPerPalletFor(r.partCode, entry, catalogPiecesPerPallet) ??
      piecesPerPalletFor(r.partCode, samePart.find((e) => e.piecesPerPallet), undefined);
    const unitPrice = unitPriceFor(gmCodes, r.partCode, r.gmDestination) ?? null;
    const netPerPallet = pickWithFallback(entry, samePart, (e) => e.netKgPerPallet) ?? null;
    const grossPerPallet = pickWithFallback(entry, samePart, (e) => e.grossKgPerPallet) ?? null;
    const pallets = ppp ? Math.ceil(r.pieces / ppp) : null;
    const netKg = ppp && netPerPallet !== null ? round2(netPerPallet * (r.pieces / ppp)) : null;
    const grossKg =
      netKg !== null && pallets !== null && grossPerPallet !== null && netPerPallet !== null
        ? round2(netKg + (grossPerPallet - netPerPallet) * pallets)
        : null;
    const line: SummaryLine = {
      partCode: r.partCode,
      easCode: r.easCode || entry?.easCode || '',
      lizhongCode: r.lizhongCode || entry?.lizhongCode || '',
      description: entry?.description ?? '',
      pieces: r.pieces,
      piecesPerPallet: ppp,
      pallets,
      unitPrice,
      netKgPerPallet: netPerPallet,
      grossKgPerPallet: grossPerPallet,
      amount: unitPrice !== null ? round2(unitPrice * r.pieces) : null,
      netKg,
      grossKg,
      invoiceNo: r.invoiceNo,
      trailerQty: typeof r.trailerQty === 'number' ? r.trailerQty : 0,
    };

    if (
      line.pallets === null ||
      line.unitPrice === null ||
      line.netKg === null ||
      line.grossKg === null
    ) {
      missing.add(r.partCode);
    }

    dest.lines.push(line);
    addLine(dest.totals, line);
    if (r.invoiceNo && !dest.invoices.includes(r.invoiceNo)) dest.invoices.push(r.invoiceNo);
  }

  const destinations = Array.from(byDest.values()).sort((a, b) => {
    if (a.country !== b.country) return a.country === 'MX' ? -1 : 1;
    return a.gmDestination.localeCompare(b.gmDestination);
  });
  const totals = emptyTotals();
  for (const d of destinations) {
    d.totals.amount = round2(d.totals.amount);
    d.totals.netKg = round2(d.totals.netKg);
    d.totals.grossKg = round2(d.totals.grossKg);
    mergeTotals(totals, d.totals);
  }
  totals.amount = round2(totals.amount);
  totals.netKg = round2(totals.netKg);
  totals.grossKg = round2(totals.grossKg);

  return { date, destinations, totals, partsMissingData: Array.from(missing).sort() };
}

/** Excel del resumen: una hoja con un bloque por destino y totales. */
export async function exportGmDailySummaryWorkbookBlob(summary: DailySummary): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Resumen del día');
  const headers = [
    'No. Parte',
    'Código EAS',
    'Lizhong P/N',
    'Descripción',
    'Piezas',
    'Pzs/Tarima',
    'Tarimas',
    'Precio unit.',
    'Importe',
    'Neto/pallet',
    'Bruto/pallet',
    'KG Neto',
    'KG Bruto',
    'Consecutivo',
    'Trailers',
  ];
  ws.columns = [14, 14, 16, 24, 10, 10, 9, 12, 14, 11, 11, 11, 11, 14, 9].map((width) => ({ width }));
  const thin = { style: 'thin' as const, color: { argb: 'FFCBD5E1' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  const title = ws.addRow([`Resumen del día — ${summary.date}`]);
  title.font = { bold: true, size: 14 };
  ws.addRow([]);

  const writeTotals = (label: string, t: SummaryTotals) => {
    const row = ws.addRow([
      label,
      '',
      '',
      '',
      t.pieces,
      '',
      t.missingPallets ? `${t.pallets}*` : t.pallets,
      '',
      t.missingPrice ? `${t.amount}*` : t.amount,
      '',
      '',
      t.missingNetKg ? `${t.netKg}*` : t.netKg,
      t.missingGrossKg ? `${t.grossKg}*` : t.grossKg,
      '',
      t.trailers,
    ]);
    row.font = { bold: true };
    row.eachCell((c) => {
      c.border = border;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    });
  };

  for (const d of summary.destinations) {
    const h = ws.addRow([
      `${d.gmDestination} (${d.realDestination})`,
      '',
      '',
      `${d.customer} · ${d.customerCode}`,
      '',
      '',
      '',
      '',
      `Consecutivos: ${d.invoices.join(', ')}`,
    ]);
    h.font = { bold: true, color: { argb: 'FF1E3A8A' } };
    const hr = ws.addRow(headers);
    hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hr.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
      c.border = border;
    });
    for (const l of d.lines) {
      const row = ws.addRow([
        l.partCode,
        l.easCode,
        l.lizhongCode,
        l.description,
        l.pieces,
        l.piecesPerPallet,
        l.pallets,
        l.unitPrice,
        l.amount,
        l.netKgPerPallet,
        l.grossKgPerPallet,
        l.netKg,
        l.grossKg,
        l.invoiceNo,
        l.trailerQty || null,
      ]);
      row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
    }
    writeTotals(`Total ${d.gmDestination}`, d.totals);
    ws.addRow([]);
  }

  writeTotals('TOTAL DEL DÍA', summary.totals);
  if (summary.partsMissingData.length > 0) {
    ws.addRow([]);
    ws.addRow([
      `* Total parcial: falta precio/KG/tarimas en la lista de códigos para: ${summary.partsMissingData.join(', ')}`,
    ]).font = { italic: true, color: { argb: 'FFB45309' } };
  }

  ws.getColumn(8).numFmt = '#,##0.0000';
  for (const c of [9, 10, 11, 12, 13]) ws.getColumn(c).numFmt = '#,##0.00';
  for (const c of [5, 6, 7]) ws.getColumn(c).numFmt = '#,##0';

  const out = await wb.xlsx.writeBuffer();
  return new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

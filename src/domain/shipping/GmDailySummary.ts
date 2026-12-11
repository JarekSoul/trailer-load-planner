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

import type { GmDailyPlanRow } from './GmDailyPlanRow';
import { findGmCodeEntry, resolveGmDestination, unitPriceFor, type GmCodeEntry } from './GmCodes';
import { rulePiecesPerPallet, shipmentPrecision } from './GmShippingRules';
import { exactSplits, splitsPallets, type PackagingSplit } from './PackagingException';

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
  /** Excepción de empaque del renglón (tarimas reales) o separación de envío exacto */
  packaging?: PackagingSplit[];
  /** Piezas por tarima estándar (aunque el empaque real sea otro) */
  stdPiecesPerPallet?: number;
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
    const samePart = gmCodes.filter((e) => e !== entry && (!entry?.country || e.country === entry.country) && !!e.serviceParts === !!entry?.serviceParts && e.partCode.trim().toUpperCase() === normPart);
    // Prioridad: reglas del destino → lista de códigos → catálogo → otras entradas de la parte
    const ppp =
      rulePiecesPerPallet(r.partCode, r.gmDestination) ??
      piecesPerPalletFor(r.partCode, entry, catalogPiecesPerPallet) ??
      piecesPerPalletFor(r.partCode, samePart.find((e) => e.piecesPerPallet), undefined);
    const unitPrice = unitPriceFor(gmCodes, r.partCode, r.gmDestination) ?? null;
    const netPerPallet = pickWithFallback(entry, samePart, (e) => e.netKgPerPallet) ?? null;
    const grossPerPallet = pickWithFallback(entry, samePart, (e) => e.grossKgPerPallet) ?? null;
    // Excepción de empaque: las tarimas son las reales; los kilos netos siguen a las piezas (con el estándar).
    // Envío exacto (Burton, Orion, Fort Wayne, Factory Zero, Auburn Hills): pallets completos + un pallet con el sobrante.
    const autoPackaging = !r.packaging?.length && ppp && shipmentPrecision(r.gmDestination) === 'exact' && Number.isInteger(ppp) && r.pieces % ppp !== 0 ? exactSplits(r.pieces, ppp) : [];
    const packaging = r.packaging?.length ? r.packaging : autoPackaging.length ? autoPackaging : undefined;
    const realPallets = packaging ? splitsPallets(packaging) : null;
    const pallets = realPallets ?? (ppp ? Math.ceil(r.pieces / ppp) : null);
    const netKg = ppp && netPerPallet !== null ? round2(netPerPallet * (r.pieces / ppp)) : null;
    // Envío exacto: el peso bruto va proporcional a las piezas (un pallet de 3 pesa 3/20 del pallet completo).
    const grossKg =
      autoPackaging.length && ppp && grossPerPallet !== null
        ? round2(grossPerPallet * (r.pieces / ppp))
        : netKg !== null && pallets !== null && grossPerPallet !== null && netPerPallet !== null
          ? round2(netKg + (grossPerPallet - netPerPallet) * pallets)
          : null;
    const line: SummaryLine = {
      partCode: r.partCode,
      easCode: r.easCode || entry?.easCode || '',
      lizhongCode: r.lizhongCode || entry?.lizhongCode || '',
      description: entry?.description ?? '',
      pieces: r.pieces,
      piecesPerPallet: realPallets !== null && !autoPackaging.length ? (packaging!.length === 1 ? packaging![0]!.piecesPerPallet : round2(r.pieces / realPallets)) : ppp,
      pallets,
      unitPrice,
      netKgPerPallet: netPerPallet,
      grossKgPerPallet: grossPerPallet,
      amount: unitPrice !== null ? round2(unitPrice * r.pieces) : null,
      netKg,
      grossKg,
      invoiceNo: r.invoiceNo,
      trailerQty: typeof r.trailerQty === 'number' ? r.trailerQty : 0,
      ...(packaging ? { packaging } : {}),
      ...(ppp ? { stdPiecesPerPallet: ppp } : {}),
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

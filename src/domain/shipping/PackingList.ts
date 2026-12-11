/**
 * PackingList (dominio)
 * Arma los PL (uno por No. de envío) a partir del Plan del Día GM. Es lógica pura:
 * el llenado del template .xlsx vive en infraestructura (PackingListGenerator).
 */

import type { GmDailyPlanRow } from './GmDailyPlanRow';
import type { GmCodeEntry } from './GmCodes';
import { resolveGmDestination } from './GmCodes';
import { buildGmDailySummary } from './GmDailySummary';
import type { PackagingSplit } from './PackagingException';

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
  /** Excepción de empaque: tarimas y piezas reales de este renglón (manda sobre el estándar). */
  packaging?: PackagingSplit[];
  /** Piezas por tarima estándar y pesos por tarima (para el peso bruto de cada tipo de pallet). */
  stdPiecesPerPallet?: number;
  netKgPerPallet?: number | null;
  grossKgPerPallet?: number | null;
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
        // lo que no traía separación son tarimas completas con las piezas repartidas parejo
        const asSplits = (x: { packaging?: PackagingSplit[]; pieces: number; pallets: number | null }): PackagingSplit[] =>
          x.packaging ?? (x.pallets ? [{ pallets: x.pallets, piecesPerPallet: round2(x.pieces / x.pallets) }] : []);
        const joined = l.packaging || existing.packaging ? [...asSplits(existing), ...asSplits(l)] : undefined;
        // un solo renglón por tipo de pallet (9×20 y no 7×20 + 2×20)
        const mergedSplits = joined && Array.from(joined.reduce((m, s) => m.set(s.piecesPerPallet, (m.get(s.piecesPerPallet) ?? 0) + s.pallets), new Map<number, number>()), ([piecesPerPallet, pallets]) => ({ pallets, piecesPerPallet }));
        existing.pieces += l.pieces;
        existing.pallets = existing.pallets !== null && l.pallets !== null ? existing.pallets + l.pallets : null;
        existing.netKg = existing.netKg !== null && l.netKg !== null ? round2(existing.netKg + l.netKg) : null;
        existing.grossKg =
          existing.grossKg !== null && l.grossKg !== null ? round2(existing.grossKg + l.grossKg) : null;
        existing.amount =
          existing.amount !== null && l.amount !== null ? round2(existing.amount + l.amount) : null;
        if (mergedSplits) existing.packaging = mergedSplits;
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
          ...(l.packaging ? { packaging: l.packaging } : {}),
          ...(l.stdPiecesPerPallet ? { stdPiecesPerPallet: l.stdPiecesPerPallet } : {}),
          netKgPerPallet: l.netKgPerPallet,
          grossKgPerPallet: l.grossKgPerPallet,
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

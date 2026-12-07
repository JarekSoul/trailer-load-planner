/**
 * EdiDemandDiff — qué cambió entre el EDI cargado y uno nuevo (para la memoria de cambios).
 */

import type { EdiOrder } from './EdiCsvAdapter';

export interface EdiDemandChange {
  day: string;
  partCode: string;
  destination: string;
  before: number;
  after: number;
}

export interface EdiDemandDiff {
  /** "parte → destino" que no estaban en ningún día del EDI anterior */
  addedParts: string[];
  /** "parte → destino" que ya no vienen en ningún día */
  removedParts: string[];
  /** Cambios de piezas por día (incluye altas y bajas), ordenados por día/parte/destino */
  changes: EdiDemandChange[];
  totalBefore: number;
  totalAfter: number;
}

const destOf = (o: EdiOrder): string => (o.destinationName || o.destinationId).trim().toUpperCase();

function fold(demand: Record<string, EdiOrder[]>): Map<string, EdiDemandChange> {
  const out = new Map<string, EdiDemandChange>();
  for (const [day, orders] of Object.entries(demand)) {
    for (const o of orders ?? []) {
      const destination = destOf(o);
      const key = `${day}|||${o.partCode}|||${destination}`;
      const curr = out.get(key) ?? { day, partCode: o.partCode, destination, before: 0, after: 0 };
      curr.after += o.pieces;
      out.set(key, curr);
    }
  }
  return out;
}

export function diffEdiDemand(prev: Record<string, EdiOrder[]>, next: Record<string, EdiOrder[]>): EdiDemandDiff {
  const before = fold(prev);
  const after = fold(next);
  const changes: EdiDemandChange[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(key)?.after ?? 0;
    const a = after.get(key)?.after ?? 0;
    if (b === a) continue;
    const ref = (after.get(key) ?? before.get(key))!;
    changes.push({ day: ref.day, partCode: ref.partCode, destination: ref.destination, before: b, after: a });
  }
  changes.sort(
    (x, y) => x.day.localeCompare(y.day) || x.partCode.localeCompare(y.partCode) || x.destination.localeCompare(y.destination),
  );
  const pairs = (m: Map<string, EdiDemandChange>) =>
    new Set(Array.from(m.values()).filter((c) => c.after > 0).map((c) => `${c.partCode} → ${c.destination}`));
  const prevPairs = pairs(before);
  const nextPairs = pairs(after);
  const sum = (m: Map<string, EdiDemandChange>) => Array.from(m.values()).reduce((acc, c) => acc + c.after, 0);
  return {
    addedParts: Array.from(nextPairs).filter((p) => !prevPairs.has(p)).sort(),
    removedParts: Array.from(prevPairs).filter((p) => !nextPairs.has(p)).sort(),
    changes,
    totalBefore: sum(before),
    totalAfter: sum(after),
  };
}

export function ediDiffSummary(d: EdiDemandDiff): string {
  if (d.changes.length === 0) return 'Sin cambios de demanda';
  const parts: string[] = [];
  if (d.addedParts.length) parts.push(`${d.addedParts.length} parte${d.addedParts.length === 1 ? ' nueva' : 's nuevas'}`);
  if (d.removedParts.length) parts.push(`${d.removedParts.length} quitada${d.removedParts.length === 1 ? '' : 's'}`);
  parts.push(`${d.changes.length} cambio${d.changes.length === 1 ? '' : 's'} de piezas`);
  return `${parts.join(', ')} (${d.totalBefore.toLocaleString('es-MX')} → ${d.totalAfter.toLocaleString('es-MX')} pzs)`;
}

/** Versión compacta para guardar en la memoria (tope de cambios listados). */
export function compactEdiDiff(d: EdiDemandDiff, maxChanges = 200): EdiDemandDiff & { truncated: number } {
  return { ...d, changes: d.changes.slice(0, maxChanges), truncated: Math.max(0, d.changes.length - maxChanges) };
}

/** Días de historial que se guardan antes de la fecha de carga (para no llenar el almacenamiento). */
export const EDI_HISTORY_DAYS = 62;

function ymdMinusDays(ymd: string, days: number): string {
  const d = new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) - days);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Ronda 6 — demanda que queda al cargar un EDI el día `fromDay` (YYYYMMDD, el día real en que se sube):
 * - `fromDay` en adelante: exactamente el EDI nuevo (lo que ya no viene desaparece = 0).
 * - Días anteriores: el historial que ya estaba (el EDI nuevo no los toca). Si no había EDI cargado,
 *   se toman del archivo nuevo.
 * - Se guardan hasta `historyDays` días antes de `fromDay`.
 */
export function mergeEdiDemandFromDay(
  prev: Record<string, EdiOrder[]>,
  next: Record<string, EdiOrder[]>,
  fromDay: string,
  historyDays = EDI_HISTORY_DAYS,
): Record<string, EdiOrder[]> {
  if (!/^\d{8}$/.test(fromDay)) return next;
  const oldest = ymdMinusDays(fromDay, historyDays);
  const hadPrevious = Object.keys(prev).length > 0;
  const past = hadPrevious ? prev : next;
  const out: Record<string, EdiOrder[]> = {};
  for (const [day, orders] of Object.entries(past)) {
    if (day < fromDay && day >= oldest) out[day] = orders;
  }
  for (const [day, orders] of Object.entries(next)) {
    if (day >= fromDay) out[day] = orders;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

const dayLabel = (day: string, today: string): string =>
  day === today ? 'hoy' : `${day.slice(6, 8)}/${day.slice(4, 6)}`;
const fmtPzs = (n: number) => n.toLocaleString('es-MX');

/** Cambios de `fromDay` en adelante: primero lo que bajó o se quitó, luego lo que subió. */
function forwardChanges(d: Pick<EdiDemandDiff, 'changes'>, fromDay: string) {
  const fwd = d.changes.filter((c) => c.day >= fromDay);
  return {
    down: fwd.filter((c) => c.after < c.before),
    up: fwd.filter((c) => c.after > c.before),
  };
}

/** Texto para la memoria de cambios: partes que bajaron / se quitaron (y las que subieron) por día. */
export function ediForwardDetails(d: Pick<EdiDemandDiff, 'changes'>, fromDay: string): string | undefined {
  const { down, up } = forwardChanges(d, fromDay);
  const line = (c: EdiDemandChange) =>
    `${dayLabel(c.day, fromDay)} ${c.partCode} → ${c.destination}: ${fmtPzs(c.before)} → ${fmtPzs(c.after)} pzs`;
  const parts: string[] = [];
  if (down.length) parts.push(`Bajaron o ya no vienen: ${down.map(line).join('; ')}`);
  if (up.length) parts.push(`Subieron o nuevas: ${up.map(line).join('; ')}`);
  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * Aviso al subir el EDI: "Se actualizó la demanda de HOY en adelante: GM 84512345 hoy: 200 pzs → 0 …".
 * Lista primero lo que bajó o se quitó (máx. `max`) y cuenta el resto.
 */
export function ediForwardNotice(d: Pick<EdiDemandDiff, 'changes'>, fromDay: string, max = 5): string {
  const { down, up } = forwardChanges(d, fromDay);
  const all = [...down, ...up];
  if (all.length === 0) return 'Se actualizó la demanda de HOY en adelante: sin cambios contra el EDI anterior.';
  const shown = all
    .slice(0, max)
    .map((c) => `${c.destination} ${c.partCode} ${dayLabel(c.day, fromDay)}: ${fmtPzs(c.before)} pzs → ${fmtPzs(c.after)}`);
  const more = all.length > max ? ` (+${all.length - max} cambio${all.length - max === 1 ? '' : 's'} más)` : '';
  const tail = down.length
    ? ' Lo ya acomodado no se tocó: lo que quedó sin demanda se ve como "sobra"; quítalo a mano si ya no se envía.'
    : '';
  return `Se actualizó la demanda de HOY en adelante: ${shown.join('; ')}${more}.${tail}`;
}

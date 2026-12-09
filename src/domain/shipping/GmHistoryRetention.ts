/**
 * GmHistoryRetention — qué fechas del historial de planes GM se conservan.
 *
 * Se conservan TODOS los planes del mes en curso y del anterior. Un mes más viejo solo se borra
 * cuando su Excel mensual ya se guardó en el respaldo (así nunca se pierde un día sin copia).
 * Siempre se queda el último plan de cada mes (de él salen los consecutivos del día siguiente, aunque
 * haya huecos de meses) y hay un tope de seguridad por si nunca se elige carpeta de respaldo.
 */

export interface RetentionOptions {
  /** Mes en curso, "YYYY-MM". */
  currentMonth: string;
  /** Cuántos meses recientes se conservan siempre (el en curso cuenta). */
  keepMonths: number;
  /** Máximo de fechas aunque no estén respaldadas. */
  hardLimit: number;
  /** Meses cuyo Excel ya se guardó en el respaldo. */
  archivedMonths: ReadonlySet<string>;
}

export const monthOfDate = (date: string): string => date.slice(0, 7);

/** Mes "YYYY-MM" desplazado `delta` meses (negativo = hacia atrás). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

export function datesToKeep(dates: string[], o: RetentionOptions): string[] {
  const sorted = [...dates].sort();
  if (sorted.length === 0) return [];
  const oldestRecent = shiftMonth(o.currentMonth, -(Math.max(1, o.keepMonths) - 1));
  const lastOfMonth = new Map<string, string>();
  for (const d of sorted) lastOfMonth.set(monthOfDate(d), d);
  let keep = sorted.filter((d) => {
    const m = monthOfDate(d);
    return m >= oldestRecent || !o.archivedMonths.has(m) || lastOfMonth.get(m) === d;
  });
  if (keep.length > o.hardLimit) keep = keep.slice(-o.hardLimit);
  return keep;
}

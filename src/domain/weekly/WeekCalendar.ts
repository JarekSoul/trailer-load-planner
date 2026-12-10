/**
 * WeekCalendar — semana a planear y demanda del EDI doblada por día.
 *
 * Fechas internas en YYYYMMDD (Ymd). La llave de semana es el lunes en ISO
 * YYYY-MM-DD. Los días de una semana a planear son lunes a sábado; el domingo
 * no se planea y su demanda se suma al lunes siguiente, salvo que se agregue el
 * domingo a la semana (`weekWithSunday`): entonces su demanda se queda en él.
 */

import type { EdiOrder } from '../shipping/EdiOrder';

export type Ymd = string;

function toDate(ymd: Ymd): Date {
  return new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
}

function toYmd(d: Date): Ymd {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/** Lunes de la semana siguiente a la que tiene estos días. */
export function nextMondayOf(days: Ymd[]): Ymd {
  return addDays(days[0]!, 7);
}

function addDays(ymd: Ymd, days: number): Ymd {
  const d = toDate(ymd);
  d.setDate(d.getDate() + days);
  return toYmd(d);
}

/**
 * "Hoy" del planeador: el día real (viernes y sábado incluidos). Solo el domingo, que no es día
 * de envío, cuenta como el lunes siguiente (Ronda 7 — hoy siempre es hoy).
 */
export function planningToday(today: Ymd): Ymd {
  return toDate(today).getDay() === 0 ? addDays(today, 1) : today;
}

/** Siguiente día de envío después de hoy: lun–vie → mañana; sábado → lunes; domingo → martes. */
export function nextShippingDay(today: Ymd): Ymd {
  const t = planningToday(today);
  return addDays(t, toDate(t).getDay() === 6 ? 2 : 1);
}

/**
 * Semana a planear: la semana LUN–SÁB que contiene a hoy (viernes y sábado incluidos). Solo el
 * domingo abre la semana del lunes siguiente.
 */
export function planningWeek(today: Ymd): { weekKey: string; days: Ymd[] } {
  const t = planningToday(today);
  const monday = addDays(t, 1 - toDate(t).getDay());
  const days = Array.from({ length: 6 }, (_, i) => addDays(monday, i));
  const weekKey = `${monday.slice(0, 4)}-${monday.slice(4, 6)}-${monday.slice(6, 8)}`;
  return { weekKey, days };
}

/** La semana con su domingo (lunes + 6) al final; si ya lo tiene, regresa lo mismo. */
export function weekWithSunday(days: Ymd[]): Ymd[] {
  const monday = days[0];
  if (monday === undefined) return days;
  const sunday = addDays(monday, 6);
  return days.includes(sunday) ? days : [...days, sunday];
}

/** El domingo anterior al lunes de la semana (el que normalmente se suma a ese lunes). */
export function previousSunday(days: Ymd[]): Ymd | null {
  return days[0] === undefined ? null : addDays(days[0], -1);
}

/** Llave de la semana (lunes ISO) que contiene el día; el domingo cuenta en la semana del lunes anterior. */
export function weekKeyOf(day: Ymd): string {
  const dow = toDate(day).getDay();
  const monday = addDays(day, dow === 0 ? -6 : 1 - dow);
  return `${monday.slice(0, 4)}-${monday.slice(4, 6)}-${monday.slice(6, 8)}`;
}

/**
 * Dobla la demanda cruda por fecha en los días de la semana: el domingo
 * anterior a days[0] se suma al lunes (salvo `foldPrevSunday: false`, cuando ese
 * domingo ya se planeó en la semana anterior); fechas fuera de [domingo, último
 * día] se ignoran. Agrupa por parte + destino. Regresa una entrada por cada día.
 */
export function foldWeekDemand(
  demandByDate: Record<string, EdiOrder[]>,
  days: Ymd[],
  opts: { foldPrevSunday?: boolean } = {},
): Record<Ymd, EdiOrder[]> {
  const monday = days[0];
  if (monday === undefined) return {};
  const acc = new Map<Ymd, Map<string, EdiOrder>>();
  for (const d of days) acc.set(d, new Map());

  const target = new Map<string, Ymd>();
  for (const d of days) target.set(d, d);
  if (opts.foldPrevSunday !== false) target.set(addDays(monday, -1), monday);

  for (const [date, orders] of Object.entries(demandByDate)) {
    const day = target.get(date);
    if (day === undefined) continue;
    const dayAcc = acc.get(day)!;
    for (const order of orders) {
      const key = `${order.partCode}|||${order.destinationName}`;
      const existing = dayAcc.get(key);
      if (existing) existing.pieces += order.pieces;
      else dayAcc.set(key, { ...order });
    }
  }

  const result: Record<Ymd, EdiOrder[]> = {};
  for (const d of days) result[d] = Array.from(acc.get(d)!.values());
  return result;
}

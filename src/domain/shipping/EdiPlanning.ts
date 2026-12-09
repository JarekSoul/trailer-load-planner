/**
 * EdiPlanning — días de planeación, fechas YYYYMMDD y arrastre de faltantes (lógica pura del EDI).
*/

import type { EdiOrder } from './EdiOrder';
export type { EdiOrder };


export interface EdiWeeklyOrder extends EdiOrder {
  dates: string[]; // sorted YYYYMMDD dates in the remaining week
}

export interface EdiParseResult {
  orders: EdiOrder[];
  tomorrowOrders: EdiOrder[];     // orders for the FIRST upcoming planning day
  nextDay: string;                // YYYYMMDD of the first upcoming planning day
  nextDayIncludes: string[];      // YYYYMMDD dates folded into the first upcoming day
  /** Próximos días a planear (viernes → sábado y lunes; el domingo se suma al lunes) */
  upcomingDays: UpcomingPlanningDay[];
  weeklyOrders: EdiWeeklyOrder[]; // remaining days (today < date <= max(Sunday, next planning day))
  weekEnd: string;                // YYYYMMDD of the last day included in weeklyOrders
  /** Demanda cruda por fecha YYYYMMDD: todas las fechas de los archivos, sin agrupar, piezas > 0 */
  demandByDate: Record<string, EdiOrder[]>;
  filesProcessed: number;
  rowsFound: number;      // rows that matched today's date
  rowsSkipped: number;    // rows with parse errors / zero qty
  unknownParts: string[]; // part codes not in catalog (warning only)
  errors: string[];       // per-file errors
}

export interface UpcomingPlanningDay {
  /** YYYYMMDD del día a planear */
  date: string;
  /** Fechas del EDI que se suman a este día (ej. lunes = domingo + lunes) */
  includes: string[];
  /** Demanda original del EDI para este día */
  orders: EdiOrder[];
}

// ── helpers ────────────────────────────────────────────────────────────────

/** Convert a plant name to a slug id: lowercase, NFD-normalised, no diacritics */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Today as "YYYYMMDD" in local time */
export function todayYYYYMMDD(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/** Tomorrow as "YYYYMMDD" relative to today */
export function tomorrowYYYYMMDD(today: string = todayYYYYMMDD()): string {
  if (today.length !== 8) return today;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(4, 6)) - 1;
  const day = Number(today.slice(6, 8));
  const next = new Date(y, m, day + 1);
  const ny = next.getFullYear();
  const nm = String(next.getMonth() + 1).padStart(2, '0');
  const nd = String(next.getDate()).padStart(2, '0');
  return `${ny}${nm}${nd}`;
}

function addDaysYYYYMMDD(date: string, days: number): string {
  if (date.length !== 8) return date;
  const d = new Date(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)) + days);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function dayOfWeek(date: string): number {
  return new Date(
    Number(date.slice(0, 4)),
    Number(date.slice(4, 6)) - 1,
    Number(date.slice(6, 8)),
  ).getDay(); // 0=Dom ... 5=Vie, 6=Sáb
}

/**
 * Próximos días de planeación con las fechas del EDI que absorbe cada uno:
 *   lun–jue → [mañana]
 *   viernes → [sábado], [domingo + lunes]
 *   sábado  → [domingo + lunes]
 *   domingo → [lunes]
 * El domingo no se planea: su demanda se suma al lunes.
 */
export function upcomingPlanningDays(
  today: string = todayYYYYMMDD(),
): Array<{ date: string; includes: string[] }> {
  if (today.length !== 8) return [];
  const dow = dayOfWeek(today);
  const d = (n: number) => addDaysYYYYMMDD(today, n);
  if (dow === 5) {
    return [
      { date: d(1), includes: [d(1)] },
      { date: d(3), includes: [d(2), d(3)] },
    ];
  }
  if (dow === 6) return [{ date: d(2), includes: [d(1), d(2)] }];
  return [{ date: d(1), includes: [d(1)] }];
}

/** Primer día de planeación siguiente ("YYYYMMDD"): vie → sáb, sáb → lun, resto → mañana. */
export function nextPlanningDayYYYYMMDD(today: string = todayYYYYMMDD()): string {
  return upcomingPlanningDays(today)[0]?.date ?? today;
}

/** Último día de planeación siguiente ("YYYYMMDD"): vie → lun. */
export function lastUpcomingPlanningDayYYYYMMDD(today: string = todayYYYYMMDD()): string {
  const days = upcomingPlanningDays(today);
  return days[days.length - 1]?.date ?? today;
}

/** End of the current Monday-Sunday week as "YYYYMMDD" */
export function getWeekEndYYYYMMDD(today: string): string {
  if (today.length !== 8) return today;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(4, 6)) - 1;
  const day = Number(today.slice(6, 8));
  const date = new Date(y, m, day);
  const dayOfWeek = (date.getDay() + 6) % 7; // Monday=0 ... Sunday=6
  const daysUntilSunday = 6 - dayOfWeek;
  const end = new Date(y, m, day + daysUntilSunday);
  const ey = end.getFullYear();
  const em = String(end.getMonth() + 1).padStart(2, '0');
  const ed = String(end.getDate()).padStart(2, '0');
  return `${ey}${em}${ed}`;
}

/**
 * Computes tomorrow's effective orders taking into account today's shortfalls (carryover)
 * or advances:
 *   tomorrowNet = max(0, origToday + origTomorrow - sentToday)
 */
export function computeTomorrowOrdersWithCarryover(
  originalToday: EdiOrder[],
  originalTomorrow: EdiOrder[],
  sentToday: EdiOrder[],
): EdiOrder[] {
  const keys = new Set<string>();
  const meta = new Map<string, { partCode: string; destinationId: string; destinationName: string }>();
  const todayMap = new Map<string, number>();
  const tomorrowMap = new Map<string, number>();
  const sentMap = new Map<string, number>();

  const register = (list: EdiOrder[], target: Map<string, number>) => {
    for (const o of list) {
      const key = `${o.partCode}|||${o.destinationId}`;
      keys.add(key);
      if (!meta.has(key)) {
        meta.set(key, {
          partCode: o.partCode,
          destinationId: o.destinationId,
          destinationName: o.destinationName,
        });
      }
      target.set(key, (target.get(key) ?? 0) + o.pieces);
    }
  };

  register(originalToday, todayMap);
  register(originalTomorrow, tomorrowMap);
  register(sentToday, sentMap);

  const result: EdiOrder[] = [];
  for (const key of keys) {
    const origToday = todayMap.get(key) ?? 0;
    const origTom = tomorrowMap.get(key) ?? 0;
    const sent = sentMap.get(key) ?? 0;
    const netTomorrow = Math.max(0, origToday + origTom - sent);
    if (netTomorrow > 0) {
      const info = meta.get(key)!;
      result.push({
        partCode: info.partCode,
        destinationId: info.destinationId,
        destinationName: info.destinationName,
        pieces: netTomorrow,
      });
    }
  }

  return result;
}

/**
 * Pedidos netos para un día próximo encadenando sobrantes/adelantos:
 *   arrastre = demandaHoy − enviadoHoy
 *   para cada día próximo (en orden): necesario = arrastre + demanda(día)
 *     · si es el día objetivo → se regresa lo necesario (> 0)
 *     · si no → arrastre = necesario − enviado(día)  (no planeado = 0 enviado)
 *
 * Los pedidos se emparejan por No. parte + destino (normalizado con `destinationKey`,
 * ya que el plan guardado trae el código GM y el EDI el nombre de planta).
 */
export function computeUpcomingDayOrders(params: {
  originalToday: EdiOrder[];
  sentToday: EdiOrder[];
  upcomingDays: Array<{ date: string; orders: EdiOrder[] }>;
  /** Lo enviado en días próximos ya planeados (YYYYMMDD → pedidos). Sin entrada = no se embarcó. */
  sentByDate: Record<string, EdiOrder[] | undefined>;
  targetDate: string;
  destinationKey?: (destinationName: string) => string;
}): EdiOrder[] {
  const destKey = params.destinationKey ?? ((n: string) => slugify(n));
  const meta = new Map<string, Omit<EdiOrder, 'pieces'>>();
  const keyOf = (o: EdiOrder) => `${o.partCode.trim().toUpperCase()}|||${destKey(o.destinationName || o.destinationId)}`;

  const add = (target: Map<string, number>, list: EdiOrder[], sign: 1 | -1, remember: boolean) => {
    for (const o of list) {
      const k = keyOf(o);
      if (remember && !meta.has(k)) {
        meta.set(k, { partCode: o.partCode, destinationId: o.destinationId, destinationName: o.destinationName });
      }
      target.set(k, (target.get(k) ?? 0) + sign * o.pieces);
    }
  };

  const carry = new Map<string, number>();
  add(carry, params.originalToday, 1, true);
  add(carry, params.sentToday, -1, false);

  for (const day of params.upcomingDays) {
    add(carry, day.orders, 1, true);
    if (day.date === params.targetDate) {
      const out: EdiOrder[] = [];
      for (const [k, pieces] of carry) {
        const info = meta.get(k);
        if (pieces > 0 && info) out.push({ ...info, pieces });
      }
      return out;
    }
    add(carry, params.sentByDate[day.date] ?? [], -1, false);
  }
  return [];
}

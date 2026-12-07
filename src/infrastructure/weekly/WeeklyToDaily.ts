/**
 * WeeklyToDaily — puente del planeador semanal al Plan diario.
 *
 * - weeklyDayToOrders: suma las líneas (extra incluidas) de los camiones del
 *   día por parte + destino GM. Convención de EdiOrder para destinos GM igual
 *   que rowsToOrders: destinationId = destinationName = gmCode.
 * - weeklyDayTrucks: los camiones del día, en el orden del plan.
 * - loadWeeklyPlanFor: el plan semanal guardado que cubre ese día (semana a
 *   planear de hoy o la semana del propio día).
 */

import type { EdiOrder } from '../edi/EdiCsvAdapter';
import { planningWeek, weekKeyOf, type Ymd } from './WeekCalendar';
import type { WeeklyLine, WeeklyPlan } from './WeeklyPlanModel';
import { loadWeeklyPlan } from './WeeklyPlanRepository';

export interface WeeklyDayTruck {
  routeKey: string;
  trailerTypeId: string;
  lines: WeeklyLine[];
}

export function weeklyDayTrucks(plan: WeeklyPlan, day: Ymd): WeeklyDayTruck[] {
  return plan.trucks
    .filter((t) => t.day === day)
    .map((t) => ({ routeKey: t.routeKey, trailerTypeId: t.trailerTypeId, lines: t.lines }));
}

export function weeklyDayToOrders(plan: WeeklyPlan, day: Ymd): EdiOrder[] {
  const acc = new Map<string, EdiOrder>();
  for (const truck of plan.trucks) {
    if (truck.day !== day) continue;
    for (const line of truck.lines) {
      if (!(line.pieces > 0)) continue;
      const key = `${line.partCode}|||${line.gmDestination}`;
      const existing = acc.get(key);
      if (existing) existing.pieces += line.pieces;
      else
        acc.set(key, {
          partCode: line.partCode,
          destinationId: line.gmDestination,
          destinationName: line.gmDestination,
          pieces: line.pieces,
        });
    }
  }
  return Array.from(acc.values());
}

/** Plan semanal guardado que incluye el día y tiene camiones para él; si no hay, null. */
export function loadWeeklyPlanFor(day: Ymd, today: Ymd): WeeklyPlan | null {
  const keys = Array.from(new Set([planningWeek(today).weekKey, weekKeyOf(day)]));
  for (const key of keys) {
    const plan = loadWeeklyPlan(key);
    if (plan && plan.days.includes(day) && plan.trucks.some((t) => t.day === day)) return plan;
  }
  return null;
}

/**
 * WeeklyPartChoices — piezas que se ofrecen al picar "Llenar" (funciones puras).
 *
 * Destacadas = las que normalmente van a la ruta: las que tienen demanda EDI
 * esta semana en esa ruta + las de la hoja Etiquetas / lista de códigos para
 * destinos de esa ruta. Cada una con su pendiente del día y de la semana.
 */

import { resolveGmDestination } from '../edi/GmCodeListAdapter';
import type { Ymd } from './WeekCalendar';
import { normPart, partDestKey, pendingPartsFor, type DemandItem, type WeeklyPlan } from './WeeklyPlanModel';

export interface RoutePart {
  partCode: string;
  gmDestination: string;
}

export interface PartChoice extends RoutePart {
  /** Pendiente en el día del camión. */
  pendingToday: number;
  /** Pendiente sumado de todos los días de la semana. */
  pendingWeek: number;
}

/**
 * Partes del catálogo para los destinos de la ruta: hoja Etiquetas (gmCode /
 * truckGroupKey) + lista de códigos (Destination KEY o DESTINO). Sin repetir;
 * orden: parte, destino.
 */
export function routeCatalogParts(
  routeKey: string,
  labelSpecs: Array<{ partCode: string; gmCode: string; truckGroupKey: string }>,
  codeList: Array<{ partCode: string; destinationKey: string; realDestination: string }>,
): RoutePart[] {
  const acc = new Map<string, RoutePart>();
  const add = (partCode: string, gmDestination: string) => {
    const part = normPart(partCode);
    if (!part) return;
    const key = partDestKey(part, gmDestination);
    if (!acc.has(key)) acc.set(key, { partCode: part, gmDestination });
  };
  for (const s of labelSpecs) if (s.truckGroupKey === routeKey) add(s.partCode, s.gmCode);
  for (const e of codeList) {
    const dest = e.destinationKey || e.realDestination;
    if (!dest) continue;
    const m = resolveGmDestination(dest);
    if (m.truckGroupKey === routeKey) add(e.partCode, m.gmCode);
  }
  return Array.from(acc.values()).sort((a, b) => a.partCode.localeCompare(b.partCode) || a.gmDestination.localeCompare(b.gmDestination));
}

/**
 * Piezas destacadas de la ruta para Llenar el camión de `day`: demanda EDI de
 * la semana en la ruta + `catalog` (ver routeCatalogParts). Orden: más
 * pendiente hoy, más pendiente en la semana, parte, destino.
 */
export function routePartChoices(plan: WeeklyPlan, items: DemandItem[], day: Ymd, routeKey: string, catalog: RoutePart[]): PartChoice[] {
  const acc = new Map<string, PartChoice>();
  const add = (partCode: string, gmDestination: string) => {
    const part = normPart(partCode);
    const key = partDestKey(part, gmDestination);
    if (!acc.has(key)) acc.set(key, { partCode: part, gmDestination, pendingToday: 0, pendingWeek: 0 });
  };
  items.forEach((it) => it.routeKey === routeKey && it.pieces > 0 && add(it.partCode, it.gmDestination));
  catalog.forEach((c) => add(c.partCode, c.gmDestination));
  for (const d of plan.days) {
    for (const p of pendingPartsFor(plan, items, d, routeKey)) {
      const c = acc.get(partDestKey(p.partCode, p.gmDestination));
      if (!c) continue;
      c.pendingWeek += p.pieces;
      if (d === day) c.pendingToday += p.pieces;
    }
  }
  return Array.from(acc.values()).sort(
    (a, b) =>
      b.pendingToday - a.pendingToday ||
      b.pendingWeek - a.pendingWeek ||
      a.partCode.localeCompare(b.partCode) ||
      a.gmDestination.localeCompare(b.gmDestination),
  );
}

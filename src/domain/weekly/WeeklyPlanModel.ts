/**
 * WeeklyPlanModel — modelo puro del plan semanal y su estado por día y ruta.
 *
 * - La demanda del EDI se normaliza por parte (trim, mayúsculas) + destino GM
 *   (gmCode de resolveGmDestination); la ruta es su truckGroupKey.
 * - Los movimientos (DemandMove) sacan piezas de un día y las llevan a otro
 *   (o las quitan con 'REMOVED'); la demanda que llega conserva su dueDay.
 *   Lo quitado queda en la cubeta 'REMOVED' (parte, destino, dueDay) y se
 *   puede regresar con un move fromDay: 'REMOVED'.
 * - Capacidad: una tarima de la parte p ocupa 1 / palletsPerTruck(p) del
 *   camión; palletsPerTruck = override por terminación → regla del destino → 26.
 * - Carga suelta (isLooseLoad: Springhill / Factory Zero): el camión no tiene
 *   capacidad; su ocupación es 0 (nunca lleno ni sobrecupo) y se cuenta en
 *   pallets enviados (truckPallets / palletsByDestination).
 */

import type { EdiOrder } from '../shipping/EdiOrder';
import { resolveGmDestination } from '../shipping/GmCodes';
import { getShippingRule, isLooseLoad, partOverride, rulePiecesPerPallet } from '../shipping/GmShippingRules';
import { weekWithSunday, type Ymd } from './WeekCalendar';

export interface WeeklyLine {
  id: string;
  partCode: string;
  gmDestination: string;
  pieces: number;
  pallets: number;
  pinned: boolean;
  extra: boolean;
  /**
   * Ids de los DemandMove que trajeron esta línea de otro día (adelanto con
   * Llenar o arrastre a un camión). Al quitar el camión se revierten.
   */
  moveIds?: string[];
}
export interface WeeklyTruck {
  id: string;
  day: Ymd;
  routeKey: string;
  trailerTypeId: string;
  lines: WeeklyLine[];
}
export interface DemandMove {
  id: string;
  partCode: string;
  gmDestination: string;
  pieces: number;
  /** 'REMOVED' = regresa demanda que se había quitado ("No se embarca") de la cubeta de ese dueDay. */
  fromDay: Ymd | 'REMOVED';
  toDay: Ymd | 'REMOVED';
  /** Día de entrega original del EDI de la demanda movida (se conserva en cadenas de movimientos). */
  dueDay: Ymd;
}
export interface WeeklyPlan {
  version: 1;
  weekKey: string;
  days: Ymd[];
  trucks: WeeklyTruck[];
  moves: DemandMove[];
}
export interface DemandItem {
  partCode: string;
  gmDestination: string;
  routeKey: string;
  pieces: number;
  dueDay: Ymd;
}
/**
 * Estado de una ruta en un día.
 * - pendingPieces / surplusPieces se calculan a nivel ruta (demanda total vs piezas planeadas).
 * - pendingPallets se suma por parte + destino (puede ser > 0 con pendingPieces = 0).
 * - plannedPieces excluye las líneas extra (esas van en extraPallets).
 * - late: hay demanda que llegó a este día después de su dueDay original.
 */
export interface RouteDayStatus {
  day: Ymd;
  routeKey: string;
  trucks: number;
  demandPieces: number;
  plannedPieces: number;
  pendingPieces: number;
  pendingPallets: number;
  extraPallets: number;
  surplusPieces: number;
  late: boolean;
}

const DEFAULT_PALLETS_PER_TRUCK = 26;
const EPS = 1e-9;

/** Número de parte normalizado (trim + mayúsculas). */
export const normPart = (p: string): string => p.trim().toUpperCase();
/** Llave parte + destino GM. */
export const partDestKey = (partCode: string, gmDestination: string): string => `${normPart(partCode)}|||${gmDestination}`;
const routeOf = (gmDestination: string): string => resolveGmDestination(gmDestination).truckGroupKey;

export function emptyPlan(weekKey: string, days: Ymd[]): WeeklyPlan {
  return { version: 1, weekKey, days: [...days], trucks: [], moves: [] };
}

/** Agrega el domingo (lunes + 6) a la semana: carga extraordinaria en domingo. */
export function addSundayToPlan(plan: WeeklyPlan): WeeklyPlan {
  const days = weekWithSunday(plan.days);
  return days === plan.days ? plan : { ...plan, days };
}

/** null si se puede quitar el domingo; si no, el motivo. */
export function canRemoveSunday(plan: WeeklyPlan): string | null {
  if (plan.days.length < 7) return null;
  const sunday = plan.days[6]!;
  if (plan.trucks.some((t) => t.day === sunday)) return 'El domingo tiene camiones: quítalos primero.';
  if (plan.moves.some((m) => m.fromDay === sunday || m.toDay === sunday)) return 'El domingo tiene movimientos de carga: regrésalos primero.';
  return null;
}

/** Quita el domingo si está vacío; si no, regresa el mismo plan. */
export function removeSundayFromPlan(plan: WeeklyPlan): WeeklyPlan {
  if (plan.days.length < 7 || canRemoveSunday(plan) !== null) return plan;
  return { ...plan, days: plan.days.slice(0, 6) };
}

/** Demanda de la semana por parte + destino GM + día (dueDay = día del EDI doblado). */
export function weekDemandItems(folded: Record<Ymd, EdiOrder[]>): DemandItem[] {
  const acc = new Map<string, DemandItem>();
  for (const [day, orders] of Object.entries(folded)) {
    for (const order of orders) {
      if (!(order.pieces > 0)) continue;
      const mapping = resolveGmDestination(order.destinationName || order.destinationId);
      const partCode = normPart(order.partCode);
      const key = `${partDestKey(partCode, mapping.gmCode)}|||${day}`;
      const existing = acc.get(key);
      if (existing) existing.pieces += order.pieces;
      else acc.set(key, { partCode, gmDestination: mapping.gmCode, routeKey: mapping.truckGroupKey, pieces: order.pieces, dueDay: day });
    }
  }
  return Array.from(acc.values());
}

/**
 * EDI del día − salidas + llegadas. Cada cubeta es (parte, destino, dueDay
 * original). Simulación hacia adelante en el orden de los movimientos: cada
 * salida se topa en lo que la cubeta tiene en ese momento en su día de origen
 * y llega exactamente eso (nunca más). Así, si el EDI recargado ya no trae la
 * demanda de origen, el destino no recibe demanda fantasma.
 */
export function effectiveDemand(items: DemandItem[], moves: DemandMove[], day: Ymd | 'REMOVED'): DemandItem[] {
  const state = simulateDemand(items, moves);
  const out: DemandItem[] = [];
  for (const [key, it] of state) if (key.startsWith(`${day}|||`) && it.pieces > 0) out.push({ ...it });
  return out;
}

/**
 * Estado de todas las cubetas (día|||parte|||destino|||dueDay) después de aplicar los moves en orden.
 * Lo quitado vive en las cubetas del "día" 'REMOVED'.
 */
export function simulateDemand(items: DemandItem[], moves: DemandMove[]): Map<string, DemandItem> {
  const state = new Map<string, DemandItem>();
  const keyOf = (day: Ymd | 'REMOVED', partCode: string, gmDestination: string, dueDay: Ymd) =>
    `${day}|||${partDestKey(partCode, gmDestination)}|||${dueDay}`;

  for (const it of items) {
    const key = keyOf(it.dueDay, it.partCode, it.gmDestination, it.dueDay);
    const existing = state.get(key);
    if (existing) existing.pieces += it.pieces;
    else state.set(key, { ...it, partCode: normPart(it.partCode) });
  }
  for (const m of moves) {
    if (m.fromDay === m.toDay || !(m.pieces > 0)) continue;
    const src = state.get(keyOf(m.fromDay, m.partCode, m.gmDestination, m.dueDay));
    const moved = src ? Math.min(m.pieces, Math.max(0, src.pieces)) : 0;
    if (moved <= 0) continue;
    src!.pieces -= moved;
    const dstKey = keyOf(m.toDay, m.partCode, m.gmDestination, m.dueDay);
    const dst = state.get(dstKey);
    if (dst) dst.pieces += moved;
    else
      state.set(dstKey, {
        partCode: normPart(m.partCode),
        gmDestination: m.gmDestination,
        routeKey: routeOf(m.gmDestination),
        pieces: moved,
        dueDay: m.dueDay,
      });
  }
  return state;
}

/**
 * Lo quitado ("No se embarca") con piezas netas > 0, una entrada por parte +
 * destino + dueDay. Orden: dueDay, ruta, parte, destino.
 */
export function removedDemand(plan: WeeklyPlan, items: DemandItem[]): DemandItem[] {
  return effectiveDemand(items, plan.moves, 'REMOVED').sort(
    (a, b) =>
      a.dueDay.localeCompare(b.dueDay) ||
      a.routeKey.localeCompare(b.routeKey) ||
      a.partCode.localeCompare(b.partCode) ||
      a.gmDestination.localeCompare(b.gmDestination),
  );
}

/** ceil(pieces / ppp), mínimo 1 si pieces > 0; sin ppp en la regla → 1 tarima. */
export function palletsFor(partCode: string, gmDestination: string, pieces: number): number {
  if (!(pieces > 0)) return 0;
  const ppp = rulePiecesPerPallet(partCode, gmDestination);
  if (!ppp || ppp <= 0) return 1;
  return Math.max(1, Math.ceil(pieces / ppp));
}

/** Tarimas que llenan un camión para la parte: override por terminación → regla → 26. */
export function palletsPerTruckFor(partCode: string, gmDestination: string): number {
  const rule = getShippingRule(gmDestination);
  if (!rule) return DEFAULT_PALLETS_PER_TRUCK;
  return partOverride(rule, partCode)?.palletsPerTruck ?? rule.palletsPerTruck ?? DEFAULT_PALLETS_PER_TRUCK;
}

/** Fracción del camión ocupada (≥ 1 − 1e-9 = lleno). Camión de carga suelta: 0 (no tiene capacidad). */
export function truckOccupancy(truck: WeeklyTruck): number {
  if (isLooseLoad(truck)) return 0;
  return truck.lines.reduce((s, l) => s + l.pallets / palletsPerTruckFor(l.partCode, l.gmDestination), 0);
}

/** Tarimas en el camión ("N pallets enviados" en carga suelta). */
export function truckPallets(truck: WeeklyTruck): number {
  return truck.lines.reduce((s, l) => s + l.pallets, 0);
}

/** Tarimas por destino GM de unas líneas (orden: destino), para desglosar Springhill / Factory Zero. */
export function palletsByDestination(lines: WeeklyLine[]): Array<{ gmDestination: string; pallets: number }> {
  const acc = new Map<string, number>();
  for (const l of lines) acc.set(l.gmDestination, (acc.get(l.gmDestination) ?? 0) + l.pallets);
  return Array.from(acc, ([gmDestination, pallets]) => ({ gmDestination, pallets }))
    .filter((d) => d.pallets > 0)
    .sort((a, b) => a.gmDestination.localeCompare(b.gmDestination));
}

export interface PendingPiecesPart {
  partCode: string;
  gmDestination: string;
  pieces: number;
}

/**
 * Piezas pendientes por parte + destino en un día y ruta: demanda efectiva −
 * líneas no extra de los camiones de ese día y ruta. Solo regresa > 0,
 * ordenadas de mayor a menor (empate: parte, destino).
 */
export function pendingPartsFor(plan: WeeklyPlan, items: DemandItem[], day: Ymd, routeKey: string): PendingPiecesPart[] {
  const acc = new Map<string, PendingPiecesPart>();
  for (const it of effectiveDemand(items, plan.moves, day)) {
    if (it.routeKey !== routeKey) continue;
    const key = partDestKey(it.partCode, it.gmDestination);
    const e = acc.get(key);
    if (e) e.pieces += it.pieces;
    else acc.set(key, { partCode: normPart(it.partCode), gmDestination: it.gmDestination, pieces: it.pieces });
  }
  for (const t of plan.trucks) {
    if (t.day !== day || t.routeKey !== routeKey) continue;
    for (const l of t.lines) {
      if (l.extra) continue;
      const e = acc.get(partDestKey(l.partCode, l.gmDestination));
      if (e) e.pieces -= l.pieces;
    }
  }
  return Array.from(acc.values())
    .filter((p) => p.pieces > 0)
    .sort((a, b) => b.pieces - a.pieces || a.partCode.localeCompare(b.partCode) || a.gmDestination.localeCompare(b.gmDestination));
}

/**
 * Lo que sobra por parte + destino en un día (todas las rutas): piezas acomodadas (líneas no extra)
 * − demanda efectiva de ese día. Solo > 0, de mayor a menor. Sirve para avisar lo acomodado que
 * quedó sin demanda cuando un EDI nuevo la bajó o la quitó (Ronda 6); no cambia nada.
 */
export function surplusPartsFor(plan: WeeklyPlan, items: DemandItem[], day: Ymd): Array<PendingPiecesPart & { routeKey: string }> {
  const acc = new Map<string, PendingPiecesPart & { routeKey: string }>();
  for (const t of plan.trucks) {
    if (t.day !== day) continue;
    for (const l of t.lines) {
      if (l.extra) continue;
      const key = partDestKey(l.partCode, l.gmDestination);
      const e = acc.get(key);
      if (e) e.pieces += l.pieces;
      else acc.set(key, { partCode: normPart(l.partCode), gmDestination: l.gmDestination, routeKey: t.routeKey, pieces: l.pieces });
    }
  }
  for (const it of effectiveDemand(items, plan.moves, day)) {
    const e = acc.get(partDestKey(it.partCode, it.gmDestination));
    if (e) e.pieces -= it.pieces;
  }
  return Array.from(acc.values())
    .filter((p) => p.pieces > EPS)
    .sort((a, b) => b.pieces - a.pieces || a.partCode.localeCompare(b.partCode) || a.gmDestination.localeCompare(b.gmDestination));
}

interface PendingPart {
  partCode: string;
  gmDestination: string;
  pallets: number;
}

function computeRouteDay(plan: WeeklyPlan, items: DemandItem[], day: Ymd, routeKey: string): { status: RouteDayStatus; pending: PendingPart[] } {
  const demand = effectiveDemand(items, plan.moves, day).filter((it) => it.routeKey === routeKey);
  const trucks = plan.trucks.filter((t) => t.day === day && t.routeKey === routeKey);

  let plannedPieces = 0;
  let extraPallets = 0;
  for (const t of trucks) {
    for (const l of t.lines) {
      if (l.extra) extraPallets += l.pallets;
      else plannedPieces += l.pieces;
    }
  }

  const pending: PendingPart[] = [];
  let pendingPallets = 0;
  for (const p of pendingPartsFor(plan, items, day, routeKey)) {
    const pallets = palletsFor(p.partCode, p.gmDestination, p.pieces);
    pending.push({ partCode: p.partCode, gmDestination: p.gmDestination, pallets });
    pendingPallets += pallets;
  }

  const demandPieces = demand.reduce((s, it) => s + it.pieces, 0);
  const late = demand.some((it) => day > it.dueDay);

  return {
    status: {
      day,
      routeKey,
      trucks: trucks.length,
      demandPieces,
      plannedPieces,
      pendingPieces: Math.max(0, demandPieces - plannedPieces),
      pendingPallets,
      extraPallets,
      surplusPieces: Math.max(0, plannedPieces - demandPieces),
      late,
    },
    pending,
  };
}

/** Estado de una ruta en un día (plannedPieces = piezas no extra planeadas). */
export function routeDayStatus(plan: WeeklyPlan, items: DemandItem[], day: Ymd, routeKey: string): RouteDayStatus {
  return computeRouteDay(plan, items, day, routeKey).status;
}

/**
 * Totales de la semana por ruta (rutas presentes en demanda, camiones o movimientos).
 * plannedPieces no cuenta lo que sobra en cada día (eso va en surplusPieces).
 */
export function weekTotals(
  plan: WeeklyPlan,
  items: DemandItem[],
): Array<{
  routeKey: string;
  demandPieces: number;
  plannedPieces: number;
  pendingPallets: number;
  extraPallets: number;
  surplusPieces: number;
  trucksMissing: number;
  /** Tarimas en los camiones de la ruta en la semana (pallets enviados). */
  loadedPallets: number;
}> {
  const routes: string[] = [];
  const addRoute = (r: string) => {
    if (!routes.includes(r)) routes.push(r);
  };
  items.forEach((it) => addRoute(it.routeKey));
  plan.trucks.forEach((t) => addRoute(t.routeKey));
  plan.moves.forEach((m) => addRoute(routeOf(m.gmDestination)));

  return routes.map((routeKey) => {
    let demandPieces = 0;
    let plannedPieces = 0;
    let pendingPallets = 0;
    let extraPallets = 0;
    let surplusPieces = 0;
    let pendingOccupancy = 0;
    let looseDaysMissing = 0;
    const loose = isLooseLoad(routeKey);
    for (const day of plan.days) {
      const { status, pending } = computeRouteDay(plan, items, day, routeKey);
      demandPieces += status.demandPieces;
      // Acomodado = lo que cubre demanda; lo que sobra va aparte.
      plannedPieces += Math.min(status.plannedPieces, status.demandPieces);
      surplusPieces += status.surplusPieces;
      pendingPallets += status.pendingPallets;
      extraPallets += status.extraPallets;
      // Carga suelta: un camión por día es la unidad; falta camión solo si hay pendiente y ninguno.
      if (loose) {
        if (status.pendingPallets > 0 && status.trucks === 0) looseDaysMissing++;
      } else for (const p of pending) pendingOccupancy += p.pallets / palletsPerTruckFor(p.partCode, p.gmDestination);
    }
    const trucksMissing = loose ? looseDaysMissing : Math.max(0, Math.ceil(pendingOccupancy - EPS));
    const loadedPallets = plan.trucks.filter((t) => t.routeKey === routeKey).reduce((s, t) => s + truckPallets(t), 0);
    return { routeKey, demandPieces, plannedPieces, pendingPallets, extraPallets, surplusPieces, trucksMissing, loadedPallets };
  });
}

/**
 * WeeklyPlanMoves — movimientos manuales de tarimas en el plan semanal (puro).
 *
 * - Las tarimas se convierten a piezas con rulePiecesPerPallet; la última
 *   tarima parcial lleva el residuo (tope: piezas de la línea o del pendiente).
 *   Sin piezas por tarima, una tarima = todas las piezas. Si la fuente trae
 *   `pieces`, manda sobre `pallets` (tope: lo disponible).
 * - Mismo día: no hay DemandMove (camión ↔ camión ↔ pendiente).
 * - Otro día o 'removed': moves vía takeDemand, anexados al final de plan.moves.
 * - La línea que llega a un camión queda fijada. Una línea extra nunca crea
 *   moves y sigue siendo extra (a pendiente o removed simplemente se borra).
 * - Ningún día se bloquea: días pasados, hoy y días con plan descargado se
 *   mueven igual que los demás (descargar solo es informativo).
 * - Adelantar un destino sin adelanto (NO_ADVANCE) y pasarse de la capacidad
 *   (OVER_CAPACITY) se rechazan salvo que opts lo permita (el usuario confirmó).
 *   Ruta distinta siempre se rechaza. Un camión de carga
 *   suelta (isLooseLoad) nunca tiene sobrecupo: todo cabe.
 * - Lo quitado ('removed') regresa con moves fromDay 'REMOVED' de su cubeta
 *   (parte, destino, dueDay), con tope en lo quitado. Para adelanto / retraso
 *   cuenta su dueDay.
 * - Se valida antes de cambiar nada; si falla, el plan no cambia.
 */

import { resolveGmDestination } from '../edi/GmCodeListAdapter';
import { canAdvanceTo, isLooseLoad, rulePiecesPerPallet } from '../edi/GmShippingRules';
import type { Ymd } from './WeekCalendar';
import { takeDemand } from './WeeklyPlanFill';
import {
  effectiveDemand,
  normPart,
  palletsFor,
  partDestKey,
  palletsPerTruckFor,
  pendingPartsFor,
  truckOccupancy,
  type DemandItem,
  type PendingPiecesPart,
  type DemandMove,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from './WeeklyPlanModel';

export type MoveTarget = { kind: 'truck'; truckId: string } | { kind: 'pending'; day: Ymd } | { kind: 'removed' };
/** `pieces` (piezas exactas) manda sobre `pallets`; ambos se topan en lo disponible. */
export type MoveSource =
  | { kind: 'line'; truckId: string; lineId: string; pallets: number; pieces?: number }
  | { kind: 'pending'; day: Ymd; partCode: string; gmDestination: string; pallets: number; pieces?: number }
  /** Lo quitado ("No se embarca") de esa parte + destino con ese día de entrega original. */
  | { kind: 'removed'; dueDay: Ymd; partCode: string; gmDestination: string; pallets: number; pieces?: number };
export type MoveRejectReason = 'NO_ADVANCE' | 'OVER_CAPACITY' | 'ROUTE_MISMATCH';
export type MoveOutcome = { ok: true; plan: WeeklyPlan; late: boolean } | { ok: false; reason: MoveRejectReason };
/** Avisos que el usuario ya confirmó: adelantar un destino sin adelanto, pasarse de la capacidad. */
export interface MoveOptions {
  allowAdvance?: boolean;
  allowOverCapacity?: boolean;
}

const EPS = 1e-9;

interface ResolvedSource {
  day: Ymd | 'REMOVED';
  /** Día contra el que se mide adelanto: el del camión / pendiente, o el dueDay de lo quitado. */
  refDay: Ymd;
  dueDay?: Ymd;
  routeKey: string;
  partCode: string;
  gmDestination: string;
  pieces: number;
  extra: boolean;
  truckId?: string;
  line?: WeeklyLine;
}

/** Piezas de `pallets` tarimas con tope en `available`; sin ppp → todo. */
function piecesOf(partCode: string, gmDestination: string, pallets: number, available: number): number {
  const ppp = rulePiecesPerPallet(partCode, gmDestination);
  if (!ppp || ppp <= 0) return available;
  return Math.min(Math.max(0, Math.floor(pallets)) * ppp, available);
}

/** Piezas pedidas: `pieces` exactas si vienen; si no, por tarimas. Tope: `available`. */
function requestedPieces(src: MoveSource, partCode: string, gmDestination: string, available: number): number {
  if (src.pieces !== undefined) return Math.min(Math.max(0, Math.floor(src.pieces)), available);
  return piecesOf(partCode, gmDestination, src.pallets, available);
}

/** Bloque completo de la fuente (sin aplicar pallets / pieces). */
function resolveBlock(plan: WeeklyPlan, items: DemandItem[], src: MoveSource): ResolvedSource | undefined {
  if (src.kind === 'line') {
    const truck = plan.trucks.find((t) => t.id === src.truckId);
    const line = truck?.lines.find((l) => l.id === src.lineId);
    if (!truck || !line) return undefined;
    return { day: truck.day, refDay: truck.day, routeKey: truck.routeKey, partCode: line.partCode, gmDestination: line.gmDestination, pieces: line.pieces, extra: line.extra, truckId: truck.id, line };
  }
  const routeKey = resolveGmDestination(src.gmDestination).truckGroupKey;
  const key = partDestKey(src.partCode, src.gmDestination);
  if (src.kind === 'removed') {
    const pieces = effectiveDemand(items, plan.moves, 'REMOVED')
      .filter((it) => partDestKey(it.partCode, it.gmDestination) === key && it.dueDay === src.dueDay)
      .reduce((sum, it) => sum + it.pieces, 0);
    return { day: 'REMOVED', refDay: src.dueDay, dueDay: src.dueDay, routeKey, partCode: normPart(src.partCode), gmDestination: src.gmDestination, pieces, extra: false };
  }
  const pending = pendingPartsFor(plan, items, src.day, routeKey).find((p) => partDestKey(p.partCode, p.gmDestination) === key)?.pieces ?? 0;
  return { day: src.day, refDay: src.day, routeKey, partCode: normPart(src.partCode), gmDestination: src.gmDestination, pieces: pending, extra: false };
}

function resolveSource(plan: WeeklyPlan, items: DemandItem[], src: MoveSource): ResolvedSource | undefined {
  const block = resolveBlock(plan, items, src);
  if (!block) return undefined;
  return { ...block, pieces: requestedPieces(src, block.partCode, block.gmDestination, block.pieces) };
}

/** Parte, destino y piezas del bloque completo de la fuente (línea, pendiente o quitado); undefined si no existe. */
export function sourceBlock(
  plan: WeeklyPlan,
  items: DemandItem[],
  src: MoveSource,
): { partCode: string; gmDestination: string; pieces: number } | undefined {
  const b = resolveBlock(plan, items, src);
  return b && { partCode: b.partCode, gmDestination: b.gmDestination, pieces: b.pieces };
}

/** Línea origen con `pieces` menos (se borra si queda en 0). */
function reduceLine(truck: WeeklyTruck, line: WeeklyLine, pieces: number): WeeklyTruck {
  const left = line.pieces - pieces;
  const lines =
    left > 0
      ? truck.lines.map((l) => (l.id === line.id ? { ...l, pieces: left, pallets: palletsFor(l.partCode, l.gmDestination, left) } : l))
      : truck.lines.filter((l) => l.id !== line.id);
  return { ...truck, lines };
}

export function movePallets(
  plan: WeeklyPlan,
  items: DemandItem[],
  src: MoveSource,
  dst: MoveTarget,
  opts: MoveOptions = {},
): MoveOutcome {
  const unchanged: MoveOutcome = { ok: true, plan, late: false };
  const s = resolveSource(plan, items, src);
  if (!s || s.pieces <= 0) return unchanged;

  const dstTruck = dst.kind === 'truck' ? plan.trucks.find((t) => t.id === dst.truckId) : undefined;
  if (dst.kind === 'truck' && !dstTruck) return unchanged;
  if (dstTruck && dstTruck.id === s.truckId) return unchanged;
  const toDay: Ymd | 'REMOVED' = dstTruck ? dstTruck.day : dst.kind === 'pending' ? dst.day : 'REMOVED';
  if (src.kind === 'pending' && dst.kind === 'pending' && toDay === s.day) return unchanged;
  if (src.kind === 'removed' && toDay === 'REMOVED') return unchanged;

  // Validación. Ningún día se bloquea (Ronda 4c): días pasados, hoy y días descargados se editan igual.
  if (dstTruck && dstTruck.routeKey !== s.routeKey) return { ok: false, reason: 'ROUTE_MISMATCH' };
  if (toDay !== 'REMOVED' && toDay < s.refDay && !opts.allowAdvance && !canAdvanceTo(s.gmDestination)) return { ok: false, reason: 'NO_ADVANCE' };

  const moves: DemandMove[] =
    !s.extra && toDay !== s.day ? takeDemand(items, plan.moves, s.day, s.partCode, s.gmDestination, s.pieces, toDay, s.dueDay) : [];

  let newDst: WeeklyTruck | undefined;
  if (dstTruck) {
    // Lo que llega de otro día recuerda sus moves; en el mismo día conserva los de la línea origen.
    const moveIds = moves.length > 0 ? moves.map((m) => m.id) : toDay === s.day ? s.line?.moveIds : undefined;
    const added: WeeklyLine = {
      id: crypto.randomUUID(),
      partCode: s.partCode,
      gmDestination: s.gmDestination,
      pieces: s.pieces,
      pallets: palletsFor(s.partCode, s.gmDestination, s.pieces),
      pinned: true,
      extra: s.extra,
      ...(moveIds?.length ? { moveIds: [...moveIds] } : {}),
    };
    newDst = { ...dstTruck, lines: [...dstTruck.lines, added] };
    if (!opts.allowOverCapacity && truckOccupancy(newDst) > 1 + EPS) return { ok: false, reason: 'OVER_CAPACITY' };
  }

  // Cambios.
  const trucks = plan.trucks.map((t) => {
    if (newDst && t.id === newDst.id) return newDst;
    if (s.line && t.id === s.truckId) return reduceLine(t, s.line, s.pieces);
    return t;
  });
  const late = toDay !== 'REMOVED' && moves.some((m) => toDay > m.dueDay);
  return { ok: true, plan: { ...plan, trucks, moves: [...plan.moves, ...moves] }, late };
}

/**
 * (Ya no lo usa la UI: al soltar en un camión se elige la cantidad.)
 * Soltar un bloque en un camión: si no cabe completo, se mueven solo las
 * tarimas completas que caben (requested = las del bloque, moved = las que se
 * mandan). Si no cabe ninguna, la fuente queda igual y movePallets la rechaza
 * con OVER_CAPACITY.
 */
export function capSourceToTruck(
  plan: WeeklyPlan,
  src: MoveSource,
  truckId: string,
): { src: MoveSource; requested: number; moved: number } {
  const requested = src.pallets;
  const truck = plan.trucks.find((t) => t.id === truckId);
  let partCode: string;
  let gmDestination: string;
  if (src.kind === 'line') {
    const line = plan.trucks.find((t) => t.id === src.truckId)?.lines.find((l) => l.id === src.lineId);
    if (!line) return { src, requested, moved: requested };
    partCode = line.partCode;
    gmDestination = line.gmDestination;
  } else {
    partCode = src.partCode;
    gmDestination = src.gmDestination;
  }
  if (!truck || isLooseLoad(truck) || (src.kind === 'line' && src.truckId === truckId)) return { src, requested, moved: requested };
  const fit = Math.max(0, Math.floor((1 - truckOccupancy(truck)) * palletsPerTruckFor(partCode, gmDestination) + EPS));
  if (fit <= 0 || fit >= requested) return { src, requested, moved: requested };
  return { src: { ...src, pallets: fit }, requested, moved: fit };
}

/**
 * Qué hay que confirmar antes de mover: adelanto de un destino sin adelanto y/o
 * sobrecupo (con el % en que queda el camión). Un rechazo duro (ruta distinta)
 * regresa ok: false.
 */
export function moveWarnings(
  plan: WeeklyPlan,
  items: DemandItem[],
  src: MoveSource,
  dst: MoveTarget,
): { ok: true; advance: boolean; overCapacityPct: number | null } | { ok: false; reason: MoveRejectReason } {
  const first = movePallets(plan, items, src, dst);
  if (first.ok) return { ok: true, advance: false, overCapacityPct: null };
  if (first.reason !== 'NO_ADVANCE' && first.reason !== 'OVER_CAPACITY') return first;
  const advance = first.reason === 'NO_ADVANCE';
  const all = movePallets(plan, items, src, dst, { allowAdvance: true, allowOverCapacity: true });
  if (!all.ok) return all;
  const over = movePallets(plan, items, src, dst, { allowAdvance: true });
  if (over.ok || over.reason !== 'OVER_CAPACITY' || dst.kind !== 'truck') return { ok: true, advance, overCapacityPct: null };
  const truck = all.plan.trucks.find((t) => t.id === dst.truckId);
  return { ok: true, advance, overCapacityPct: truck ? Math.round(truckOccupancy(truck) * 100) : null };
}

/**
 * Opciones del selector de cantidad al llevar `available` piezas de una parte
 * a un camión (en tarimas completas):
 * - half: lo que falta para 50 % (si ya pasa de 50 %, 0.5 × capacidad de la parte).
 * - full: lo que falta para 100 %.
 * - all: todo el bloque.
 * Cada una se topa en `available`; las que dan 0 o lo mismo que otra se omiten.
 * Camión desconocido, de carga suelta (sin capacidad) o parte sin piezas por
 * tarima: solo `all`.
 */
export function quantityOptions(
  plan: WeeklyPlan,
  truckId: string,
  partCode: string,
  gmDestination: string,
  available: number,
): { half?: number; full?: number; all: number } {
  const all = Math.max(0, available);
  const truck = plan.trucks.find((t) => t.id === truckId);
  const ppp = rulePiecesPerPallet(partCode, gmDestination);
  if (!truck || isLooseLoad(truck) || !ppp || ppp <= 0) return { all };
  const ppt = palletsPerTruckFor(partCode, gmDestination);
  const occ = truckOccupancy(truck);
  const palletsTo = (limit: number) => Math.max(0, Math.floor((limit - occ) * ppt + EPS));
  // Medio camión solo si el camión va abajo de la mitad: lo que falta para llegar al 50 %.
  const halfPallets = occ < 0.5 - EPS ? palletsTo(0.5) : 0;
  const half = Math.min(halfPallets * ppp, all);
  const full = Math.min(palletsTo(1) * ppp, all);
  const out: { half?: number; full?: number; all: number } = { all };
  if (full > 0 && full !== all) out.full = full;
  if (half > 0 && half !== all && half !== out.full) out.half = half;
  return out;
}

/** Pendiente de un día y ruta para el panel "Demanda de otros días". */
export interface OtherDayPending {
  day: Ymd;
  routeKey: string;
  parts: PendingPiecesPart[];
}

/**
 * Pendiente de los demás días abiertos de la semana para `routes` (orden:
 * días de la semana, luego el orden de `routes`). Omite `day` y los grupos
 * vacíos. Incluye días pasados y descargados (ninguno se bloquea): lo que no salió se puede traer.
 */
export function otherDaysPending(plan: WeeklyPlan, items: DemandItem[], day: Ymd, routes: string[]): OtherDayPending[] {
  const out: OtherDayPending[] = [];
  for (const d of plan.days) {
    if (d === day) continue;
    for (const routeKey of routes) {
      const parts = pendingPartsFor(plan, items, d, routeKey);
      if (parts.length > 0) out.push({ day: d, routeKey, parts });
    }
  }
  return out;
}

/** Camión de otro día con carga, para el panel ("En camión 1 San Luis Potosí"). */
export interface OtherDayTruck {
  truckId: string;
  /** Número del camión en su día y ruta (1, 2, …). */
  index: number;
  lines: WeeklyLine[];
}

/** Lo que ya va en camiones de un día y ruta, para el panel "Demanda de otros días". */
export interface OtherDayLoaded {
  day: Ymd;
  routeKey: string;
  trucks: OtherDayTruck[];
}

/**
 * Camiones con carga de los demás días para `routes` (mismo orden que
 * otherDaysPending). Omite `day` y los camiones vacíos; ningún día se bloquea.
 */
export function otherDaysLoaded(plan: WeeklyPlan, day: Ymd, routes: string[]): OtherDayLoaded[] {
  const out: OtherDayLoaded[] = [];
  for (const d of plan.days) {
    if (d === day) continue;
    for (const routeKey of routes) {
      const trucks = plan.trucks
        .filter((t) => t.day === d && t.routeKey === routeKey)
        .map((t, i) => ({ truckId: t.id, index: i + 1, lines: t.lines }))
        .filter((t) => t.lines.length > 0);
      if (trucks.length > 0) out.push({ day: d, routeKey, trucks });
    }
  }
  return out;
}

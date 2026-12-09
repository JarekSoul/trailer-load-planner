/**
 * Textos de la memoria de cambios para el planeador semanal (puros).
 */
import type { MoveSource, MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import type { WeeklyPlan, WeeklyTruck } from '@domain/weekly/WeeklyPlanModel';
import type { Ymd } from '@domain/weekly/WeekCalendar';
import type { AuditActionType } from '@presentation/gateway';
import { dayLabel, routeLabel } from '../components/weekly/weekLabels';

const truckPieces = (t: WeeklyTruck | undefined): number => (t ? t.lines.reduce((acc, l) => acc + l.pieces, 0) : 0);

/** Número del camión dentro de su día y ruta ("Camión 2"). */
export function truckName(plan: WeeklyPlan, truckId: string): string {
  const t = plan.trucks.find((x) => x.id === truckId);
  if (!t) return 'camión';
  const idx = plan.trucks.filter((x) => x.day === t.day && x.routeKey === t.routeKey).findIndex((x) => x.id === truckId);
  return `Camión ${idx + 1} ${routeLabel(t.routeKey)} ${dayLabel(t.day)}`;
}

function sourceDay(plan: WeeklyPlan, src: MoveSource): Ymd | 'REMOVED' | undefined {
  if (src.kind === 'line') return plan.trucks.find((t) => t.id === src.truckId)?.day;
  if (src.kind === 'pending') return src.day;
  return 'REMOVED';
}

function targetDay(plan: WeeklyPlan, dst: MoveTarget): Ymd | 'REMOVED' | undefined {
  if (dst.kind === 'truck') return plan.trucks.find((t) => t.id === dst.truckId)?.day;
  if (dst.kind === 'pending') return dst.day;
  return 'REMOVED';
}

/** Acción de memoria según de dónde a dónde va la carga. */
export function classifyMove(plan: WeeklyPlan, src: MoveSource, dst: MoveTarget, today: Ymd): AuditActionType {
  if (dst.kind === 'removed') return 'LOAD_REMOVED';
  if (src.kind === 'removed') return 'LOAD_RETURNED';
  const from = sourceDay(plan, src);
  const to = targetDay(plan, dst);
  if (from && to && from !== 'REMOVED' && to !== 'REMOVED') {
    if (to === today && from > today) return 'PASSED_TO_TODAY';
    if (to < from) return 'LOAD_ADVANCED';
  }
  return 'LOAD_MOVED';
}

const ACTION_VERB: Partial<Record<AuditActionType, string>> = {
  LOAD_REMOVED: 'Quitado (no se embarca)',
  LOAD_RETURNED: 'Regresado',
  PASSED_TO_TODAY: 'Pasado a hoy',
  LOAD_ADVANCED: 'Adelantado',
  LOAD_MOVED: 'Movido',
};

function placeLabel(plan: WeeklyPlan, where: MoveSource | MoveTarget): string {
  if (where.kind === 'truck' || where.kind === 'line') return truckName(plan, where.truckId);
  if (where.kind === 'pending') return `pendiente ${dayLabel(where.day)}`;
  return 'No se embarca';
}

/** Piezas que se movieron, comparando el plan antes y después. */
export function movedPieces(before: WeeklyPlan, after: WeeklyPlan, src: MoveSource, dst: MoveTarget): number {
  if (dst.kind === 'truck') {
    return Math.max(
      0,
      truckPieces(after.trucks.find((t) => t.id === dst.truckId)) - truckPieces(before.trucks.find((t) => t.id === dst.truckId)),
    );
  }
  if (src.kind === 'line') {
    const lineOf = (p: WeeklyPlan) =>
      p.trucks.find((t) => t.id === src.truckId)?.lines.find((l) => l.id === src.lineId)?.pieces ?? 0;
    return Math.max(0, lineOf(before) - lineOf(after));
  }
  const oldIds = new Set(before.moves.map((m) => m.id));
  return after.moves.filter((m) => !oldIds.has(m.id)).reduce((acc, m) => acc + m.pieces, 0);
}

export interface MoveText {
  action: AuditActionType;
  summary: string;
  day?: Ymd;
  before: { from: string; to: string };
}

/** Texto de un movimiento ya hecho. `planForNames` es el plan donde existen origen y destino. */
export function describeMove(
  before: WeeklyPlan,
  after: WeeklyPlan,
  src: MoveSource,
  dst: MoveTarget,
  today: Ymd,
  block: { partCode: string; gmDestination: string } | undefined,
): MoveText {
  const action = classifyMove(after, src, dst, today);
  const pieces = movedPieces(before, after, src, dst);
  const from = placeLabel(before, src);
  const to = placeLabel(after, dst);
  const what = block ? `${block.partCode} → ${block.gmDestination}` : 'carga';
  const day = targetDay(after, dst);
  return {
    action,
    summary: `${ACTION_VERB[action] ?? 'Movido'}: ${pieces.toLocaleString('es-MX')} pzs de ${what} (${from} → ${to})`,
    day: day && day !== 'REMOVED' ? day : undefined,
    before: { from, to },
  };
}

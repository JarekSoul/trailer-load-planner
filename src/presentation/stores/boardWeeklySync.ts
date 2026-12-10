/**
 * boardWeeklySync — sincronía en vivo entre el tablero de Plan del día y el planeador semanal.
 *
 * Llena los ganchos de `syncHooks` (se importa una vez al arrancar la app). Reglas:
 * - El plan semanal es la fuente de verdad de qué va en cada camión de cada día; el tablero es
 *   la vista detallada del día al que está ligado (`weeklySourceDay`).
 * - Solo las acciones manuales disparan la sincronía (nunca init, rehidratación ni carga de EDI);
 *   el reflejo se aplica con `whileSyncing` y sin memoria de cambios propia: una acción = una
 *   entrada de memoria y un paso de deshacer (etiquetado en los dos stores).
 * - Ningún día se bloquea (Ronda 4c): días pasados, hoy y descargados se editan en ambos lados.
 */
import { boardFromWeekly, boardRouteConflicts, boardSignature, weeklyDaySignature, weeklyFromBoard, type WeeklyFromBoardResult } from '@domain/weekly/WeeklyBoardSync';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { foldDemandForWeek } from '@presentation/stores/weekly/weeklyModel';
import { weekDemandItems, type DemandItem, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { dayLabel } from '../components/weekly/weekLabels';
import { useCatalogStore } from './useCatalogStore';
import { boardLinkedDay, usePlanStore } from './usePlanStore';
import { MOVE_REASON_TEXT, useWeeklyPlanStore } from './useWeeklyPlanStore';
import { syncHooks, whileSyncing } from './syncHooks';

const catalog = () => {
  const c = useCatalogStore.getState();
  return { parts: c.parts, destinations: c.destinations, trailerTypes: c.trailerTypes };
};

/** Demanda de la semana con el EDI actual. */
const itemsFor = (days: Ymd[]): DemandItem[] => weekDemandItems(foldDemandForWeek(usePlanStore.getState().ediDemandByDate, days));

/** Estado del planeador con la semana que contiene `day` (lo inicializa si nadie lo ha abierto). */
function weeklyStateFor(day: Ymd) {
  let ws = useWeeklyPlanStore.getState();
  if (!ws.initialized) {
    ws.init();
    ws = useWeeklyPlanStore.getState();
  }
  return ws.plan.days.includes(day) ? ws : null;
}

const pzs = (n: number) => `${Math.round(n).toLocaleString('es-MX')} pzs`;

/** Aviso en español de lo que hizo la sincronía (adelantos y sobras). */
function syncNotice(r: WeeklyFromBoardResult): string | undefined {
  const parts: string[] = [];
  const byDay = new Map<Ymd, number>();
  for (const a of r.advanced) byDay.set(a.fromDay, (byDay.get(a.fromDay) ?? 0) + a.pieces);
  for (const [day, pieces] of byDay) parts.push(`Se adelantaron ${pzs(pieces)} de ${dayLabel(day)}`);
  for (const s of r.surplus) {
    parts.push(
      s.noAdvance
        ? `${s.gmDestination} normalmente no se adelanta: ${pzs(s.pieces)} de ${s.partCode} quedan como sobra`
        : `${pzs(s.pieces)} de ${s.partCode} quedan como sobra (no hay pendiente en días siguientes)`,
    );
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

const sameWeekly = (a: WeeklyPlan, b: WeeklyPlan) =>
  JSON.stringify(a.trucks) === JSON.stringify(b.trucks) && JSON.stringify(a.moves) === JSON.stringify(b.moves);

syncHooks.boardChanged = (day, prev, next) => {
  const ws = weeklyStateFor(day);
  if (!ws) return { ok: true, board: next, notice: 'Ese día no está en la semana abierta del planeador: no se sincronizó' };
  const { destinations } = catalog();
  const before = new Set(prev ? boardRouteConflicts(prev, ws.plan, day, destinations) : []);
  if (boardRouteConflicts(next, ws.plan, day, destinations).some((id) => !before.has(id))) {
    return { ok: false, reason: MOVE_REASON_TEXT.ROUTE_MISMATCH };
  }
  const r = weeklyFromBoard(ws.plan, itemsFor(ws.plan.days), day, prev, next, destinations);
  if (sameWeekly(r.weekly, ws.plan)) return { ok: true, board: r.board };
  const tag = crypto.randomUUID();
  whileSyncing(() => useWeeklyPlanStore.getState().applyFromBoard(r.weekly, tag));
  return { ok: true, board: r.board, tag, notice: syncNotice(r) };
};

syncHooks.weeklyChanged = (prev, next) => {
  const ps = usePlanStore.getState();
  const day = boardLinkedDay(ps);
  if (!day || !ps.plan || !next.days.includes(day)) return null;
  const { items } = useWeeklyPlanStore.getState();
  if (weeklyDaySignature(prev, items, day) === weeklyDaySignature(next, items, day)) return null;
  const board = boardFromWeekly(ps.plan, next, items, day, catalog(), { defaultTrailerTypeId: ps.trailerTypeId });
  if (boardSignature(board) === boardSignature(ps.plan)) return null;
  const tag = crypto.randomUUID();
  whileSyncing(() => usePlanStore.getState().applyFromWeekly(board, tag));
  return tag;
};

syncHooks.partner = (from, op, tag) =>
  whileSyncing(() =>
    from === 'weekly' ? usePlanStore.getState().popPaired(op, tag) : useWeeklyPlanStore.getState().popPaired(op, tag),
  );

syncHooks.rebuildBoard = (day, board, preserve) => {
  const ws = weeklyStateFor(day);
  if (!ws) return null;
  return boardFromWeekly(board, ws.plan, itemsFor(ws.plan.days), day, catalog(), {
    preserve,
    defaultTrailerTypeId: usePlanStore.getState().trailerTypeId,
  });
};

syncHooks.weeklyPlanFor = (day) => weeklyStateFor(day)?.plan ?? null;

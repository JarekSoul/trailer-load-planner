import { create } from 'zustand';
import { addPieceToTruck as addPieceToTruckPure, addTruck, fillTruck as fillTruckPure, fillTruckWithPart as fillTruckWithPartPure, refillDay, removeTrucks, setTruckCount as setTruckCountPure } from '@domain/weekly/WeeklyPlanFill';
import { addSundayToPlan, canRemoveSunday, emptyPlan, removeSundayFromPlan, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { isLooseLoad } from '@domain/shipping/GmShippingRules';
import { movePallets, sourceBlock, type MoveSource, type MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import { nextMondayOf, nextShippingDay, planningToday, planningWeek, weekKeyOf, type Ymd } from '@domain/weekly/WeekCalendar';
import { todayYYYYMMDD } from '@domain/shipping/EdiPlanning';
import { createDebouncedWriter, downloadedDays, isHydrating, loadWeeklyPlan, recordChange, registerRehydrator, saveWeeklyPlan, WEEKLY_UI_KEY, WEEKLY_UI_VERSION, writeVersioned, type AuditActionType, type ChangeInput, type DownloadedDay } from '@presentation/gateway';
import { dayLabel, looseNoFillText, routeLabel } from '@presentation/components/weekly/weekLabels';
import { usePlanStore } from './usePlanStore';
import { isSyncing, stripTag, syncHooks, withTag } from './syncHooks';
import { describeMove, truckName } from './weeklyChangeText';
import { DEFAULT_TRAILER_TYPE, MOVE_REASON_TEXT, WeeklyPlanState } from '@presentation/stores/weekly/weeklyTypes';
import { pushHistory, itemsFor, weekOffsetOf, shiftWeeks, type WeeklyUiData, loadWeeklyUi, initialToday, initialWeek } from '@presentation/stores/weekly/weeklyModel';

export { MOVE_REASON_TEXT } from '@presentation/stores/weekly/weeklyTypes';
export type { WeeklyView, WeeklyPlanState } from '@presentation/stores/weekly/weeklyTypes';
export { dayDownloadStatus, todayViewDay, tomorrowViewDay, planViewDay } from '@presentation/stores/weekly/weeklyModel';

export const useWeeklyPlanStore = create<WeeklyPlanState>((set, get) => {
  /** Aplica un plan nuevo: historia, limpia futuro y guarda. Mismo objeto → no-op. */
  /**
   * Acción manual: guarda, refleja el cambio en el tablero de Plan del día (si está ligado a un
   * día que cambió) y deja un solo paso de deshacer para las dos pantallas.
   */
  const commit = (next: WeeklyPlan): void => {
    const { plan, history } = get();
    if (next === plan) return;
    saveWeeklyPlan(next);
    const tag = isSyncing() ? null : (syncHooks.weeklyChanged?.(plan, next) ?? null);
    if (tag) syncNote = 'también en Plan del día';
    set({ plan: next, history: pushHistory(history, plan, tag), future: [], lastMessage: null });
  };
  /** Nota para la entrada de memoria de la acción en curso (el tablero también cambió). */
  let syncNote: string | undefined;

  /** Camión de carga suelta (Springhill / Factory Zero): sin capacidad, "Llenar" no aplica. */
  const looseTruck = (truckId: string): boolean => {
    const truck = get().plan.trucks.find((t) => t.id === truckId);
    return truck !== undefined && isLooseLoad(truck);
  };

  /** Carga una semana guardada tal cual (descargar no la cambia) y lee qué días se descargaron. */
  const loadWeek = (weekKey: string, days: Ymd[], saveEmpty: boolean) => {
    const saved = loadWeeklyPlan(weekKey);
    const plan = saved ?? emptyPlan(weekKey, days);
    if (!saved && saveEmpty) saveWeeklyPlan(plan);
    return {
      plan,
      items: itemsFor(usePlanStore.getState().ediDemandByDate, plan.days),
      downloaded: downloadedDays(plan.days),
    };
  };

  /** Entrada de memoria del planeador (semana actual). */
  const log = (input: Omit<ChangeInput, 'origin' | 'week'>) => {
    const note = syncNote;
    syncNote = undefined;
    const details = [input.details, note].filter(Boolean).join(' · ') || undefined;
    return recordChange({ origin: 'planeador', week: get().plan.weekKey, ...input, details });
  };

  const truckOf = (truckId: string) => get().plan.trucks.find((t) => t.id === truckId);
  const pzs = (n: number) => `${n.toLocaleString('es-MX')} pzs`;

  /** Movimiento ya aplicado: entrada con origen/destino/piezas. */
  const logMove = (before: WeeklyPlan, after: WeeklyPlan, src: MoveSource, dst: MoveTarget, override?: AuditActionType) => {
    const block = sourceBlock(before, get().items, src);
    const t = describeMove(before, after, src, dst, get().today, block);
    log({
      action: override ?? t.action,
      summary: override === 'PASSED_TO_TODAY' ? t.summary.replace(/^[^:]+:/, 'Pasado a hoy:') : t.summary,
      day: t.day,
      before: t.before.from,
      after: t.before.to,
    });
  };

  /**
   * Tras deshacer/rehacer: si la entrada venía de una acción sincronizada, el tablero hace lo
   * mismo; si no, el tablero (si está ligado a un día que cambió) se pone al día. true si el
   * tablero también cambió.
   */
  /** Si la semana siguiente ya tiene camiones/movimientos en su lunes, mover el domingo causaría doble conteo. */
  const nextWeekMondayBusy = (plan: WeeklyPlan): string | null => {
    const monday = nextMondayOf(plan.days);
    const nextPlan = loadWeeklyPlan(weekKeyOf(monday));
    if (!nextPlan) return null;
    const busy = nextPlan.trucks.some((t) => t.day === monday) || nextPlan.moves.some((m) => m.fromDay === monday || m.toDay === monday);
    return busy
      ? 'El lunes de la semana siguiente ya tiene camiones o movimientos: quítalos antes de cambiar el domingo (su demanda cambiaría).'
      : null;
  };

  /** Deshacer/rehacer un cambio de domingo cambia qué demanda cae en cada día: se recalcula. */
  const refreshItemsIfDaysChanged = (before: WeeklyPlan, after: WeeklyPlan): void => {
    if (before.days.length === after.days.length) return;
    set({ items: itemsFor(usePlanStore.getState().ediDemandByDate, after.days), downloaded: downloadedDays(after.days) });
  };

  const afterUndoRedo = (op: 'undo' | 'redo', before: WeeklyPlan, after: WeeklyPlan, tag: string | undefined): boolean => {
    if (isSyncing()) return false;
    if (tag && syncHooks.partner?.('weekly', op, tag)) return true;
    return (syncHooks.weeklyChanged?.(before, after) ?? null) !== null;
  };

  return {
    today: initialToday,
    plan: emptyPlan(initialWeek.weekKey, initialWeek.days),
    items: [],
    downloaded: new Map<Ymd, DownloadedDay>(),
    weekOffset: 0,
    initialized: false,
    lastMessage: null,
    // Rehidratación al crear el store: vista, día seleccionado y deshacer/rehacer.
    ...loadWeeklyUi(),

    init: (today = todayYYYYMMDD()) => {
      const { weekKey, days } = planningWeek(today);
      const curr = get();
      // Ya inicializado y mismo día: conserva la semana abierta (la de hoy o la que Jarek eligió a
      // mano en esta sesión), plan, historia y vista; re-sincroniza demanda y lee los días que se
      // descargaron mientras tanto (p. ej. desde Plan del día).
      if (
        curr.initialized &&
        curr.today === today &&
        (curr.weekOffset !== 0 || curr.plan.weekKey === weekKey)
      ) {
        set({ items: itemsFor(usePlanStore.getState().ediDemandByDate, curr.plan.days) });
        get().refreshDownloads();
        return;
      }
      // Ronda 7: al abrir siempre se arranca en la semana de hoy. Lo guardado de otra semana
      // (weekKey viejo) no manda a esa semana: deshacer/rehacer y día seleccionado solo se
      // conservan si son de esta semana; el día de la vista Días, solo si cae en esta semana.
      const keep = !curr.initialized && curr.weekOffset === 0 && curr.hydratedWeekKey === weekKey;
      const inWeek = (d: Ymd | null) => (d !== null && days.includes(d) ? d : null);
      set({
        today,
        ...loadWeek(weekKey, days, true),
        selectedDay: keep ? inWeek(curr.selectedDay) : null,
        planDay: inWeek(curr.planDay),
        weekOffset: 0,
        initialized: true,
        lastMessage: null,
        history: keep ? curr.history : [],
        future: keep ? curr.future : [],
      });
    },

    syncDemand: (demandByDate) => {
      set({ items: itemsFor(demandByDate, get().plan.days) });
    },

    addSunday: () => {
      const { plan } = get();
      const next = addSundayToPlan(plan);
      if (next === plan) return;
      const busy = nextWeekMondayBusy(plan);
      if (busy) {
        set({ lastMessage: busy });
        return;
      }
      commit(next);
      set({ items: itemsFor(usePlanStore.getState().ediDemandByDate, next.days), downloaded: downloadedDays(next.days) });
      log({ action: 'WEEK_DAYS_CHANGED', summary: `Se agregó el domingo ${dayLabel(next.days[6]!)} a la semana`, day: next.days[6] });
    },

    removeSunday: () => {
      const { plan } = get();
      const why = canRemoveSunday(plan);
      if (why) {
        set({ lastMessage: why });
        return;
      }
      const busy = nextWeekMondayBusy(plan);
      if (busy) {
        set({ lastMessage: busy });
        return;
      }
      const next = removeSundayFromPlan(plan);
      if (next === plan) return;
      commit(next);
      set({ items: itemsFor(usePlanStore.getState().ediDemandByDate, next.days), downloaded: downloadedDays(next.days) });
      log({ action: 'WEEK_DAYS_CHANGED', summary: `Se quitó el domingo ${dayLabel(plan.days[6]!)} de la semana`, day: plan.days[6] });
    },

    setTruckCount: (day, routeKey, n) => {
      const { plan, items } = get();
      const next = setTruckCountPure(plan, items, day, routeKey, n, DEFAULT_TRAILER_TYPE);
      if (next === plan) return;
      const count = (p: WeeklyPlan) => p.trucks.filter((t) => t.day === day && t.routeKey === routeKey).length;
      commit(next);
      log({
        action: 'TRUCK_COUNT_CHANGED',
        summary: `Camiones ${routeLabel(routeKey)} ${dayLabel(day)}: ${count(plan)} → ${count(next)}`,
        day,
        before: count(plan),
        after: count(next),
      });
    },

    refill: (day, routeKey) => {
      const { plan, items } = get();
      const next = refillDay(plan, items, day, routeKey);
      if (next === plan) return;
      commit(next);
      log({ action: 'ROUTE_REFILLED', summary: `Rellenado ${routeLabel(routeKey)} ${dayLabel(day)}`, day });
    },

    fillTruck: (truckId, target, allowExtra) => {
      const { plan, items } = get();
      if (looseTruck(truckId)) {
        set({ lastMessage: looseNoFillText(truckOf(truckId)!.routeKey) });
        return { plan, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };
      }
      const r = fillTruckPure(plan, items, truckId, target, allowExtra);
      const before = plan.trucks.find((t) => t.id === truckId);
      const after = r.plan.trucks.find((t) => t.id === truckId);
      const addedNothing =
        r.plan === plan ||
        (before !== undefined &&
          after !== undefined &&
          after.lines.length === before.lines.length &&
          r.plan.moves.length === plan.moves.length);
      if (addedNothing) {
        if (r.blockedAdvance) set({ lastMessage: MOVE_REASON_TEXT.NO_ADVANCE });
        return { ...r, plan };
      }
      commit(r.plan);
      const t = truckOf(truckId);
      log({
        action: 'TRUCK_FILLED',
        summary: `${target === 1 ? 'Llenar' : 'Llenar a la mitad'} (automático): ${truckName(r.plan, truckId)}${
          r.advancedPieces > 0 ? ` · adelantó ${pzs(r.advancedPieces)}` : ''
        }${r.extraPallets > 0 ? ` · ${r.extraPallets} tarimas extra` : ''}`,
        day: t?.day,
        after: { advancedPieces: r.advancedPieces, extraPallets: r.extraPallets },
      });
      return r;
    },

    fillTruckWithPart: (truckId, target, partCode, gmDestination, opts) => {
      const { plan, items } = get();
      if (looseTruck(truckId)) {
        set({ lastMessage: looseNoFillText(truckOf(truckId)!.routeKey) });
        return { plan, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };
      }
      const r = fillTruckWithPartPure(plan, items, truckId, target, partCode, gmDestination, opts);
      if (r.plan === plan) {
        if (!r.needsPieces) set({ lastMessage: 'No se agregó nada: el camión ya está en la meta' });
        return r;
      }
      const piecesOf = (p: WeeklyPlan) =>
        p.trucks.find((t) => t.id === truckId)?.lines.reduce((acc, l) => acc + l.pieces, 0) ?? 0;
      commit(r.plan);
      log({
        action: 'TRUCK_FILLED',
        summary: `${target === 1 ? 'Llenar' : 'Llenar a la mitad'} con ${partCode} → ${gmDestination}: ${truckName(r.plan, truckId)} +${pzs(
          piecesOf(r.plan) - piecesOf(plan),
        )}${r.advancedPieces > 0 ? ` (adelantó ${pzs(r.advancedPieces)})` : ''}`,
        day: truckOf(truckId)?.day,
        before: piecesOf(plan),
        after: piecesOf(r.plan),
      });
      return r;
    },

    move: (src, dst, opts) => {
      const { plan, items } = get();
      const r = movePallets(plan, items, src, dst, opts);
      if (!r.ok) {
        set({ lastMessage: MOVE_REASON_TEXT[r.reason] });
        return r;
      }
      if (r.plan === plan) return r;
      commit(r.plan);
      logMove(plan, r.plan, src, dst);
      return r;
    },

    addTruckAndMove: (day, routeKey, src, opts) => {
      const { plan, items } = get();
      const added = addTruck(plan, items, day, routeKey, DEFAULT_TRAILER_TYPE);
      const dst: MoveTarget = { kind: 'truck', truckId: added.truckId };
      const r = movePallets(added.plan, items, src, dst, opts);
      if (!r.ok) {
        set({ lastMessage: MOVE_REASON_TEXT[r.reason] });
        return r;
      }
      commit(r.plan);
      logMove(added.plan, r.plan, src, dst, day === planningToday(get().today) ? 'PASSED_TO_TODAY' : undefined);
      return r;
    },

    addPiece: (day, routeKey, truckId, partCode, gmDestination, pieces) => {
      const { plan, items } = get();
      const n = Math.floor(pieces);
      if (!(n > 0) || !partCode.trim()) return false;
      let base = plan;
      let target = truckId;
      if (!target || !plan.trucks.some((t) => t.id === target && t.day === day && t.routeKey === routeKey)) {
        const added = addTruck(plan, items, day, routeKey, DEFAULT_TRAILER_TYPE);
        base = added.plan;
        target = added.truckId;
      }
      const next = addPieceToTruckPure(base, items, target, partCode, gmDestination, n);
      if (next === base) return false;
      commit(next);
      const part = partCode.trim().toUpperCase();
      log({
        action: 'PIECE_ADDED',
        summary: `Pieza agregada: ${pzs(n)} de ${part} → ${gmDestination} en ${truckName(next, target)}${
          base !== plan ? ' (camión nuevo)' : ''
        }`,
        day,
        after: { partCode: part, gmDestination, pieces: n },
      });
      return true;
    },

    setTrailerType: (truckId, trailerTypeId) => {
      const { plan } = get();
      const truck = plan.trucks.find((t) => t.id === truckId);
      if (!truck || truck.trailerTypeId === trailerTypeId) return;
      const name = truckName(plan, truckId);
      commit({ ...plan, trucks: plan.trucks.map((t) => (t.id === truckId ? { ...t, trailerTypeId } : t)) });
      log({
        action: 'TRAILER_TYPE_CHANGED',
        summary: `Tipo de remolque de ${name}: ${truck.trailerTypeId} → ${trailerTypeId}`,
        day: truck.day,
        before: truck.trailerTypeId,
        after: trailerTypeId,
      });
    },

    removeTruck: (truckId) => {
      const { plan, items } = get();
      const truck = plan.trucks.find((t) => t.id === truckId);
      if (!truck) return;
      const name = truckName(plan, truckId);
      commit(removeTrucks(plan, items, new Set([truckId])));
      log({
        action: 'TRUCK_REMOVED',
        summary: `Quitado ${name} (${pzs(truck.lines.reduce((acc, l) => acc + l.pieces, 0))})`,
        day: truck.day,
        before: truck.lines.map((l) => ({ partCode: l.partCode, gmDestination: l.gmDestination, pieces: l.pieces })),
      });
    },

    undo: () => {
      const { history, future, plan } = get();
      if (history.length === 0) return;
      const top = history[history.length - 1]!;
      const prev = stripTag(top);
      saveWeeklyPlan(prev);
      set({ plan: prev, history: history.slice(0, -1), future: [withTag(structuredClone(plan), top.syncTag), ...future] });
      refreshItemsIfDaysChanged(plan, prev);
      const both = afterUndoRedo('undo', plan, prev, top.syncTag);
      log({ action: 'UNDO', summary: `Deshacer en el planeador${both ? ' (también en Plan del día)' : ''}` });
    },

    redo: () => {
      const { history, future, plan } = get();
      if (future.length === 0) return;
      const top = future[0]!;
      const next = stripTag(top);
      saveWeeklyPlan(next);
      set({ plan: next, history: pushHistory(history, plan, top.syncTag), future: future.slice(1) });
      refreshItemsIfDaysChanged(plan, next);
      const both = afterUndoRedo('redo', plan, next, top.syncTag);
      log({ action: 'REDO', summary: `Rehacer en el planeador${both ? ' (también en Plan del día)' : ''}` });
    },

    applyFromBoard: (next, tag) => {
      const { plan, history } = get();
      if (next === plan) return;
      saveWeeklyPlan(next);
      set({ plan: next, history: pushHistory(history, plan, tag), future: [], lastMessage: null });
    },

    popPaired: (op, tag) => {
      const { history, future, plan } = get();
      if (op === 'undo') {
        const top = history[history.length - 1];
        if (!top || top.syncTag !== tag) return false;
        const prev = stripTag(top);
        saveWeeklyPlan(prev);
        set({ plan: prev, history: history.slice(0, -1), future: [withTag(structuredClone(plan), tag), ...future], lastMessage: null });
        return true;
      }
      const top = future[0];
      if (!top || top.syncTag !== tag) return false;
      const next = stripTag(top);
      saveWeeklyPlan(next);
      set({ plan: next, history: pushHistory(history, plan, tag), future: future.slice(1), lastMessage: null });
      return true;
    },

    refreshDownloads: () => {
      set({ downloaded: downloadedDays(get().plan.days) });
    },

    setView: (view) => {
      const { today, plan, weekOffset } = get();
      set({ view });
      // Ronda 7: Hoy siempre muestra hoy (regresa a su semana); Mañana abre la semana del siguiente
      // día de envío si no es la abierta (sábado → lunes). Solo vista: no cambia datos.
      if (view === 'today' && weekOffset !== 0) get().goToWeek(0);
      if (view === 'tomorrow') {
        const n = nextShippingDay(today);
        if (!plan.days.includes(n)) get().goToWeek(weekOffsetOf(today, n));
      }
    },
    selectDay: (day) => set({ selectedDay: day }),
    setPlanDay: (day) => set({ planDay: day }),

    goToWeek: (offset) => {
      const { today, planDay, weekOffset } = get();
      const target = Math.trunc(offset);
      if (target === 0 && weekOffset === 0) {
        get().init(today);
        return;
      }
      if (target === 0) {
        // Regreso a la semana de hoy: recarga como al abrir pero conserva el día de la vista Días
        // (planViewDay toma el mismo día de la semana).
        set({ initialized: false, weekOffset: 0, hydratedWeekKey: null });
        get().init(today);
        set({ planDay });
        return;
      }
      // Otra semana (anterior o siguiente): se edita igual que la de hoy. Una semana vacía no se
      // guarda hasta que se edite.
      const { weekKey, days } = planningWeek(shiftWeeks(today, target));
      set({
        ...loadWeek(weekKey, days, false),
        selectedDay: null,
        weekOffset: target,
        lastMessage: null,
        history: [],
        future: [],
      });
    },
  };
});

// ---------------------------------------------------------------------------
// Persistencia de vista, día seleccionado y deshacer/rehacer (los planes por semana se
// guardan aparte en cada commit). Las rehidrataciones no escriben.
// ---------------------------------------------------------------------------

const weeklyUiWriter = createDebouncedWriter(() => {
  const s = useWeeklyPlanStore.getState();
  const data: WeeklyUiData = {
    weekKey: s.plan.weekKey,
    view: s.view,
    selectedDay: s.selectedDay,
    planDay: s.planDay,
    history: s.history,
    future: s.future,
  };
  writeVersioned(WEEKLY_UI_KEY, WEEKLY_UI_VERSION, data);
});

useWeeklyPlanStore.subscribe((state, prev) => {
  if (isHydrating() || !state.initialized) return;
  if (
    state.view !== prev.view ||
    state.selectedDay !== prev.selectedDay ||
    state.planDay !== prev.planDay ||
    state.history !== prev.history ||
    state.future !== prev.future ||
    state.plan.weekKey !== prev.plan.weekKey
  ) {
    weeklyUiWriter.schedule();
  }
});

registerRehydrator('useWeeklyPlanStore', () => {
  weeklyUiWriter.cancel();
  const { today } = useWeeklyPlanStore.getState();
  useWeeklyPlanStore.setState({ ...loadWeeklyUi(), initialized: false, weekOffset: 0, lastMessage: null });
  useWeeklyPlanStore.getState().init(today);
});

import { create } from 'zustand';
import type { Destination, LoadPlan, PartNumber, Pallet, TrailerType } from '@domain/entities';
import { boardPalletsFor, findDestinationForGm, placeOnBoard } from '@domain/weekly/WeeklyBoardSync';
import { isLooseLoad } from '@domain/shipping/GmShippingRules';
import { compactEdiDiff, diffEdiDemand, ediDiffSummary, ediForwardDetails, mergeEdiDemandFromDay } from '@domain/shipping/EdiDemandDiff';
import { todayYYYYMMDD } from '@domain/shipping/EdiPlanning';
import { container, createDebouncedWriter, isHydrating, loadWeeklyPlanFor, PLAN_STATE_KEY, PLAN_STATE_VERSION, recordChange, registerRehydrator, takeSnapshot, weeklyDayToOrders, weeklyDayTrucks, writeVersioned, type ChangeInput } from '@infrastructure/index';
import { useCatalogStore } from './useCatalogStore';
import { isSyncing, stripTag, syncHooks, withTag } from './syncHooks';
import { BoardEditResult, PlanState } from '@presentation/stores/plan/planTypes';
import { type PlanData, PERSISTED_FIELDS, defaultPlanData, loadPersistedPlanData, persistedSlice, log, palletLabel, containerLabel, pushHistory, boardLinkedDay, linkedFields, nextTrailerId } from '@presentation/stores/plan/planModel';

export { findDestinationForGm };
export type { DailyOrderItem, BoardEditResult, WeeklyLoadResult, ApplyEdiInput } from '@presentation/stores/plan/planTypes';
export { boardLinkedDay, loadPersistedPlanData } from '@presentation/stores/plan/planModel';

export const usePlanStore = create<PlanState>((set, get) => {
  const runAutoPlan = async (
    parts: PartNumber[],
    destinations: Destination[],
    trailerTypes: TrailerType[],
  ): Promise<void> => {
    const { date, truckCount, trailerTypeId, orders, plan, history } = get();
    const trailerType = trailerTypes.find((t) => t.id === trailerTypeId) ?? trailerTypes[0];
    if (!trailerType) return;

    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const destinationsById = new Map(destinations.map((d) => [d.id, d]));

    const ordersForDate = orders.filter((o) => !o.date || o.date === date);
    const activeOrders = ordersForDate.length > 0 ? ordersForDate : orders;

    const summary = await container.useCases.autoPlanLoads.execute({
      date,
      orders: activeOrders,
      truckCount,
      trailerType,
      partsByCode,
      destinationsById,
      save: false,
    });

    set({
      plan: summary.plan,
      extraTrucksNeeded: summary.extraTrucksNeeded,
      history: pushHistory(history, plan),
      future: [],
    });
  };

  const catalog = () => {
    const c = useCatalogStore.getState();
    return { parts: c.parts, destinations: c.destinations, trailerTypes: c.trailerTypes };
  };

  /**
   * Aplica una edición manual del tablero (ningún día es de solo lectura), la refleja
   * en el planeador si el tablero está ligado (un solo paso de deshacer para los dos), guarda y
   * deja una sola entrada en la memoria de cambios (con el aviso de la sincronía, si hubo).
   */
  const editBoard = (
    next: LoadPlan,
    entry: Omit<ChangeInput, 'origin'>,
    extra: Partial<PlanData> = {},
  ): BoardEditResult => {
    const state = get();
    const day = boardLinkedDay(state);
    let board = next;
    let tag: string | undefined;
    let notice: string | undefined;
    if (day && !isSyncing() && syncHooks.boardChanged) {
      const r = syncHooks.boardChanged(day, state.plan, next);
      if (!r.ok) return r;
      board = r.board;
      tag = r.tag;
      notice = r.notice;
    }
    set({
      plan: board,
      history: pushHistory(state.history, state.plan, tag),
      future: [],
      ...extra,
      ...(day ? linkedFields(board, state.date) : {}),
    });
    log({ ...entry, details: [entry.details, notice].filter(Boolean).join(' · ') || undefined });
    return notice ? { ok: true, notice } : { ok: true };
  };

  /** Tablero ligado armado otra vez desde el planeador (sin tocar el planeador). */
  const rebuildLinked = (preserve: boolean, entry: Omit<ChangeInput, 'origin'>): BoardEditResult | null => {
    const state = get();
    const day = boardLinkedDay(state);
    if (!day) return null;
    const rebuilt = syncHooks.rebuildBoard?.(day, state.plan, preserve);
    if (!rebuilt) return null;
    set({ plan: rebuilt, history: pushHistory(state.history, state.plan), future: [], extraTrucksNeeded: 0, ...linkedFields(rebuilt, state.date) });
    log(entry);
    return { ok: true };
  };

  /** Deshacer/rehacer del tablero; si la entrada vino de una acción sincronizada, el planeador también. */
  const stepHistory = (op: 'undo' | 'redo'): void => {
    const state = get();
    const { history, future, plan } = state;
    const stack = op === 'undo' ? history : future;
    if (stack.length === 0) return;
    const top = op === 'undo' ? history[history.length - 1]! : future[0]!;
    let target: LoadPlan = stripTag(top);
    const day = boardLinkedDay(state);
    let both = false;
    if (!isSyncing()) {
      if (top.syncTag && syncHooks.partner?.('board', op, top.syncTag)) both = true;
      else if (day && syncHooks.boardChanged) {
        const r = syncHooks.boardChanged(day, plan, target);
        if (r.ok) {
          target = r.board;
          both = !!r.tag;
        }
      }
    }
    set({
      ...(op === 'undo'
        ? { plan: target, history: history.slice(0, -1), future: plan ? [withTag(structuredClone(plan), top.syncTag), ...future] : future }
        : { plan: target, history: pushHistory(history, plan, top.syncTag), future: future.slice(1) }),
      ...(day ? linkedFields(target, state.date) : {}),
    });
    log({
      action: op === 'undo' ? 'UNDO' : 'REDO',
      summary: `${op === 'undo' ? 'Deshacer' : 'Rehacer'} en el tablero de Plan del día${both ? ' (también en el planeador)' : ''}`,
      day: state.date,
    });
  };

  return {
  // Rehidratación: el estado guardado se lee al crear el store, antes de que cualquier página
  // corra su init o sus efectos. Leer no escribe nada.
  ...defaultPlanData(),
  ...loadPersistedPlanData(),

  setDate: (date) => {
    const before = get().date;
    if (date === before) return;
    set({ date });
    log({ action: 'BOARD_SETTINGS_CHANGED', summary: `Fecha del tablero: ${before} → ${date}`, day: date, before, after: date, mergeKey: 'board-date' });
  },
  setTruckCount: (count) => {
    const state = get();
    const before = state.truckCount;
    const truckCount = Math.max(1, Math.floor(count || 1));
    if (truckCount === before) return { ok: true };
    const entry = {
      action: 'BOARD_SETTINGS_CHANGED' as const,
      summary: `Camiones del tablero: ${before} → ${truckCount}`,
      day: state.date,
      before,
      after: truckCount,
      mergeKey: 'board-trucks',
    };
    if (!boardLinkedDay(state)) {
      set({ truckCount });
      log(entry);
      return { ok: true };
    }
    // Tablero ligado: se agregan trailers vacíos o se quitan los últimos (su carga va a Sin asignar).
    const plan = state.plan!;
    let next: LoadPlan = { ...plan, trailers: [...plan.trailers], unassigned: [...plan.unassigned] };
    while (next.trailers.length < truckCount) {
      next = { ...next, trailers: [...next.trailers, { id: nextTrailerId(next), typeId: state.trailerTypeId, destinationIds: [], pallets: [] }] };
    }
    while (next.trailers.length > truckCount) {
      const gone = next.trailers[next.trailers.length - 1]!;
      next = {
        ...next,
        trailers: next.trailers.slice(0, -1),
        unassigned: [...next.unassigned, ...gone.pallets.map((p) => ({ ...p, locked: false, slotIndex: null }))],
      };
    }
    return editBoard(next, entry);
  },
  setTrailerTypeId: (trailerTypeId) => {
    const before = get().trailerTypeId;
    if (trailerTypeId === before) return;
    set({ trailerTypeId });
    log({
      action: 'BOARD_SETTINGS_CHANGED',
      summary: `Tipo de caja del tablero: ${before} → ${trailerTypeId}`,
      day: get().date,
      before,
      after: trailerTypeId,
    });
  },
  setOrders: (orders) => set({ orders, weeklySourceDay: '' }),
  setEdiSnapshot: (ediTodayOrders, ediTomorrowOrders, originalTodayOrders, upcomingDays, loadedFor) =>
    set({
      weeklySourceDay: '',
      ediTodayOrders,
      ediTomorrowOrders,
      ediOriginalTodayOrders: originalTodayOrders ?? ediTodayOrders,
      ediUpcomingDays: upcomingDays ?? [],
      ediLoadedFor: loadedFor ?? '',
    }),
  setEdiDemandByDate: (ediDemandByDate) => set({ ediDemandByDate }),

  applyEdi: (input) => {
    const prevDemand = get().ediDemandByDate;
    const snapshotId = takeSnapshot(`Antes de cargar EDI (${input.fileNames.join(', ') || 'sin nombre'})`, 'antes');
    // Ronda 6: el EDI nuevo manda de HOY (día real en que se sube) en adelante; lo de días anteriores
    // se queda como historial. Lo que ya no viene de hoy en adelante desaparece (= 0).
    const fromDay = input.loadedFor || input.todayIso.replace(/-/g, '');
    const demandByDate = mergeEdiDemandFromDay(prevDemand, input.demandByDate, fromDay);
    const diff = diffEdiDemand(prevDemand, demandByDate);
    // Solo demanda y pedidos de hoy: el tablero (plan/history) y el planeador no se tocan. Si el
    // tablero de hoy está ligado al planeador, sigue ligado (sus pedidos son los del tablero).
    const state = get();
    const keepLink = boardLinkedDay(state) !== null && state.date === input.todayIso;
    set({
      date: input.todayIso,
      orders: keepLink ? state.orders : input.dailyOrders,
      weeklySourceDay: keepLink ? state.weeklySourceDay : '',
      ediTodayOrders: input.todayOrders,
      ediTomorrowOrders: input.tomorrowOrders,
      ediOriginalTodayOrders: input.originalTodayOrders,
      ediUpcomingDays: input.upcomingDays,
      ediLoadedFor: input.loadedFor,
      ediDemandByDate: demandByDate,
    });
    const files = input.fileNames.join(', ');
    const details = [
      ediForwardDetails(diff, fromDay),
      input.advancedPieces > 0 ? `Adelanto: +${input.advancedPieces} pzs` : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    return recordChange({
      origin: 'edi',
      action: 'EDI_UPLOADED',
      summary: `EDI cargado: ${input.dailyOrders.length} envíos para hoy${files ? ` (${files})` : ''} · demanda de hoy en adelante: ${ediDiffSummary(diff)}`,
      details: details || undefined,
      day: input.loadedFor,
      diff: compactEdiDiff(diff),
      snapshotId: snapshotId ?? undefined,
      snapshotWhen: 'antes',
    });
  },

  addOrder: (order) => {
    const state = get();
    const entry = {
      action: 'SHIPMENT_ADDED' as const,
      summary: `Envío agregado: ${order.partCode} (${order.pieces} pzs → ${order.destinationId})`,
      day: order.date,
      after: order,
    };
    const day = boardLinkedDay(state);
    if (!day) {
      set({ orders: [...state.orders, order] });
      log(entry);
      return { ok: true };
    }
    // Tablero ligado: la parte entra al tablero (trailer de su ruta con lugar) y de ahí al planeador.
    const cat = catalog();
    const pallets: Pallet[] = boardPalletsFor(order.partCode, order.destinationId, order.pieces, cat, state.trailerTypeId);
    const weekly = syncHooks.weeklyPlanFor?.(day) ?? null;
    const next = weekly
      ? placeOnBoard(state.plan!, pallets, weekly, day, cat)
      : { ...state.plan!, unassigned: [...state.plan!.unassigned, ...pallets.map((p) => ({ ...p, locked: false }))] };
    return editBoard(next, entry);
  },

  removeOrder: (index) => {
    const state = get();
    const removed = state.orders[index];
    if (!removed) return { ok: true };
    const entry = {
      action: 'SHIPMENT_REMOVED' as const,
      summary: `Envío quitado del plan: ${removed.partCode} (${removed.pieces} pzs → ${removed.destinationId})`,
      day: removed.date,
      before: removed,
    };
    if (!boardLinkedDay(state)) {
      set({ orders: state.orders.filter((_, idx) => idx !== index) });
      log(entry);
      return { ok: true };
    }
    // Tablero ligado: se quitan sus tarimas del tablero (y la sincronía las quita del planeador).
    const isIt = (p: Pallet) => p.partCode === removed.partCode && p.destinationId === removed.destinationId;
    const plan = state.plan!;
    const next: LoadPlan = {
      ...plan,
      trailers: plan.trailers.map((t) => {
        const pallets = t.pallets.filter((p) => !isIt(p)).map((p, idx) => ({ ...p, slotIndex: idx }));
        return { ...t, pallets, destinationIds: Array.from(new Set(pallets.map((p) => p.destinationId))) };
      }),
      unassigned: plan.unassigned.filter((p) => !isIt(p)),
    };
    return editBoard(next, entry);
  },

  loadSavedPlan: async (date) => {
    const saved = await container.repositories.planRepo.load(date);
    if (saved) {
      set({ plan: saved, history: [], future: [], weeklySourceDay: '' });
      log({ action: 'BOARD_LOADED', summary: `Tablero guardado del ${date} cargado`, day: date });
    }
  },

  autoPlan: async (parts, destinations, trailerTypes) => {
    // Tablero ligado: los camiones los manda el planeador; se acomoda de nuevo con ellos.
    const linked = rebuildLinked(false, {
      action: 'BOARD_AUTOPLAN',
      summary: `Acomodo automático del ${get().date} con los camiones del planeador semanal`,
      day: get().date,
    });
    if (linked) return linked.ok ? { ok: true, notice: 'El tablero está ligado al planeador: se acomodó con sus camiones.' } : linked;
    await runAutoPlan(parts, destinations, trailerTypes);
    const { plan, date } = get();
    log({
      action: 'BOARD_AUTOPLAN',
      summary: `Acomodo automático del ${date}: ${plan?.trailers.length ?? 0} camiones, ${plan?.unassigned.length ?? 0} tarimas sin asignar`,
      day: date,
    });
    return { ok: true };
  },

  movePallet: (palletId, targetTrailerId, targetIndex, parts, trailerTypes) => {
    const { plan } = get();
    if (!plan) return { ok: false, reason: 'No hay tablero' };

    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const trailerTypesById = new Map(trailerTypes.map((t) => [t.id, t]));

    const res = container.useCases.movePallet.execute({
      plan,
      palletId,
      targetTrailerId,
      targetIndex,
      lockOnMove: true,
      trailerTypesById,
      partsByCode,
    });
    if (res.plan === plan) return { ok: true };

    const label = palletLabel(plan, palletId);
    return editBoard(res.plan, {
      action: 'BOARD_PALLET_MOVED',
      summary: `Tarima ${label.text}: ${containerLabel(label.from)} → ${containerLabel(targetTrailerId)}`,
      day: get().date,
      before: label.from,
      after: targetTrailerId,
    });
  },

  movePartBlock: (
    sourceTrailerId,
    partCode,
    destinationId,
    targetTrailerId,
    parts,
    trailerTypes,
  ) => {
    const { plan } = get();
    if (!plan) return { ok: false, reason: 'No hay tablero' };

    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const trailerTypesById = new Map(trailerTypes.map((t) => [t.id, t]));

    const res = container.useCases.movePallet.movePartBlock({
      plan,
      sourceTrailerId,
      partCode,
      destinationId,
      targetTrailerId,
      lockOnMove: true,
      trailerTypesById,
      partsByCode,
    });

    if (res.plan === plan) return { ok: true };
    return editBoard(res.plan, {
      action: 'BOARD_BLOCK_MOVED',
      summary: `Bloque ${partCode} → ${destinationId}: ${containerLabel(sourceTrailerId)} → ${containerLabel(targetTrailerId)}`,
      day: get().date,
      before: sourceTrailerId,
      after: targetTrailerId,
    });
  },

  togglePalletLock: (palletId) => {
    const { plan } = get();
    if (!plan) return { ok: false, reason: 'No hay tablero' };
    const nextPlan = container.useCases.lockPallet.toggle(plan, palletId);
    const locked = [...nextPlan.trailers.flatMap((t) => t.pallets), ...nextPlan.unassigned].find((p) => p.id === palletId)?.locked;
    return editBoard(nextPlan, {
      action: 'BOARD_PALLET_LOCKED',
      summary: `Tarima ${palletLabel(plan, palletId).text} ${locked ? 'fijada' : 'liberada'}`,
      day: get().date,
      after: locked,
    });
  },

  loadFromWeekly: async (day, parts, destinations, trailerTypes) => {
    const weekly = loadWeeklyPlanFor(day, todayYYYYMMDD());
    if (!weekly) return { unplaced: 0, mixedTrailerTypes: false, trailerTypeName: '' };
    const trucks = weeklyDayTrucks(weekly, day);
    const truckIds = weekly.trucks.filter((t) => t.day === day).map((t) => t.id);
    const iso = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
    const typeNameOf = (id: string) => (trailerTypes.find((t) => t.id === id) ?? trailerTypes[0])?.name ?? id;

    // Ya ligado a ese día: se pone al día con el planeador conservando el acomodo manual.
    if (boardLinkedDay(get()) === day) {
      const r = rebuildLinked(true, {
        action: 'BOARD_FROM_WEEKLY',
        summary: `Tablero del ${iso} puesto al día con el planeador semanal (se conservó el acomodo)`,
        day,
      });
      if (r?.ok) {
        const types = new Set(trucks.map((t) => t.trailerTypeId));
        return { unplaced: 0, mixedTrailerTypes: types.size > 1, trailerTypeName: typeNameOf(get().trailerTypeId) };
      }
    }
    const destIdFor = (gmCode: string) => findDestinationForGm(destinations, gmCode)?.id ?? gmCode;
    const firstType = trucks[0]?.trailerTypeId;
    const mixedTrailerTypes = new Set(trucks.map((t) => t.trailerTypeId)).size > 1;

    set({
      date: iso,
      truckCount: Math.max(1, trucks.length),
      ...(firstType && trailerTypes.some((t) => t.id === firstType) ? { trailerTypeId: firstType } : {}),
      orders: weeklyDayToOrders(weekly, day).map((o) => ({
        date: iso,
        partCode: o.partCode,
        pieces: o.pieces,
        destinationId: destIdFor(o.destinationId),
      })),
    });
    const trailerTypeName = typeNameOf(get().trailerTypeId);
    await runAutoPlan(parts, destinations, trailerTypes);
    const logLoaded = (unplacedCount: number) =>
      log({
        action: 'BOARD_FROM_WEEKLY',
        summary: `Tablero del ${iso} tomado del planeador semanal: ${trucks.length} camiones${
          unplacedCount > 0 ? `, ${unplacedCount} tarimas no quedaron igual` : ''
        }`,
        day,
      });

    let plan = get().plan;
    if (!plan) {
      set({ weeklySourceDay: iso });
      const unplaced = trucks.reduce((acc, t) => acc + t.lines.reduce((a, l) => a + Math.ceil(l.pallets), 0), 0);
      logLoaded(unplaced);
      return { unplaced, mixedTrailerTypes, trailerTypeName };
    }

    // Tarimas disponibles por parte + destino, en el orden en que quedaron, y dónde las puso autoPlan
    const pool = new Map<string, string[]>();
    const originalTrailer = new Map<string, string | 'UNASSIGNED'>();
    const keyOf = (partCode: string, destinationId: string) => `${partCode}|||${destinationId}`;
    for (const t of plan.trailers) for (const p of t.pallets) originalTrailer.set(p.id, t.id);
    for (const p of plan.unassigned) originalTrailer.set(p.id, 'UNASSIGNED');
    for (const p of [...plan.trailers.flatMap((t) => t.pallets), ...plan.unassigned]) {
      const k = keyOf(p.partCode, p.destinationId);
      pool.set(k, [...(pool.get(k) ?? []), p.id]);
    }

    // 1) Qué tarima va a qué trailer (mismo orden que el camión semanal)
    let unplaced = 0;
    const assignments: Array<{ palletId: string; trailerId: string }> = [];
    trucks.forEach((truck, idx) => {
      const trailer = plan!.trailers[idx];
      for (const line of truck.lines) {
        const wanted = Math.ceil(line.pallets);
        const available = pool.get(keyOf(line.partCode, destIdFor(line.gmDestination))) ?? [];
        const taken = trailer ? available.splice(0, wanted) : [];
        unplaced += wanted - taken.length;
        for (const palletId of taken) assignments.push({ palletId, trailerId: trailer!.id });
      }
    });
    // Tarimas que el plan diario generó de más: se quedan donde las puso autoPlan
    for (const rest of pool.values()) unplaced += rest.length;

    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const trailerTypesById = new Map(trailerTypes.map((t) => [t.id, t]));
    const move = (palletId: string, targetTrailerId: string | 'UNASSIGNED') =>
      container.useCases.movePallet.execute({
        plan: plan!,
        palletId,
        targetTrailerId,
        lockOnMove: true,
        trailerTypesById,
        partsByCode,
      });
    const fits = (res: ReturnType<typeof move>, trailerId: string) =>
      res.validation.trailerResults[trailerId]?.valid !== false;

    // Carga suelta (Springhill / Factory Zero): el trailer de ese camión no tiene capacidad.
    const dayTrucks = weekly.trucks.filter((t) => t.day === day);
    plan = {
      ...plan,
      trailers: plan.trailers.map((t, idx) => (dayTrucks[idx] && isLooseLoad(dayTrucks[idx]!) ? { ...t, looseLoad: true } : t)),
    };

    // 2) Se sacan las tarimas asignadas y se meten en su trailer solo si cabe
    for (const { palletId } of assignments) plan = move(palletId, 'UNASSIGNED').plan;
    const rejected: string[] = [];
    for (const { palletId, trailerId } of assignments) {
      const res = move(palletId, trailerId);
      if (fits(res, trailerId)) plan = res.plan;
      else rejected.push(palletId);
    }
    // 3) Las que no cupieron regresan a donde las puso autoPlan (si ahí todavía caben)
    for (const palletId of rejected) {
      unplaced += 1;
      const original = originalTrailer.get(palletId) ?? 'UNASSIGNED';
      if (original === 'UNASSIGNED') continue;
      const res = move(palletId, original);
      if (fits(res, original)) {
        plan = container.useCases.lockPallet.toggle(res.plan, palletId, false);
      }
    }

    // Cada trailer recuerda su camión del planeador (mismo orden).
    plan = { ...plan, trailers: plan.trailers.map((t, idx) => (truckIds[idx] ? { ...t, weeklyTruckId: truckIds[idx] } : t)) };
    set({ plan, weeklySourceDay: iso });
    logLoaded(unplaced);
    return { unplaced, mixedTrailerTypes, trailerTypeName };
  },

  replanKeepingLocks: (parts, destinations, trailerTypes) => {
    const { plan, trailerTypeId } = get();
    if (!plan) return { ok: false, reason: 'No hay tablero' };

    const linked = rebuildLinked(true, {
      action: 'BOARD_REPLAN',
      summary: `Reacomodo del ${get().date} con los camiones del planeador semanal`,
      day: get().date,
    });
    if (linked) return linked;

    const trailerType = trailerTypes.find((t) => t.id === trailerTypeId) ?? trailerTypes[0];
    if (!trailerType) return { ok: false, reason: 'No hay tipo de caja' };

    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const destinationsById = new Map(destinations.map((d) => [d.id, d]));

    const res = container.useCases.replanKeepingLocks.execute({
      plan,
      trailerType,
      partsByCode,
      destinationsById,
    });

    return editBoard(
      res.plan,
      { action: 'BOARD_REPLAN', summary: `Reacomodo del ${get().date} respetando tarimas fijas`, day: get().date },
      { extraTrucksNeeded: res.extraTrucksNeeded },
    );
  },

  undo: () => stepHistory('undo'),

  redo: () => stepHistory('redo'),

  applyFromWeekly: (next, tag) => {
    const state = get();
    if (next === state.plan) return;
    set({
      plan: next,
      history: pushHistory(state.history, state.plan, tag),
      future: [],
      ...linkedFields(next, state.date),
    });
  },

  popPaired: (op, tag) => {
    const state = get();
    const { history, future, plan } = state;
    const top = op === 'undo' ? history[history.length - 1] : future[0];
    if (!top || top.syncTag !== tag) return false;
    const target = stripTag(top);
    set({
      ...(op === 'undo'
        ? { plan: target, history: history.slice(0, -1), future: plan ? [withTag(structuredClone(plan), tag), ...future] : future }
        : { plan: target, history: pushHistory(history, plan, tag), future: future.slice(1) }),
      ...(boardLinkedDay(state) ? linkedFields(target, state.date) : {}),
    });
    return true;
  },

  savePlan: async (parts, trailerTypes) => {
    const { plan } = get();
    if (!plan) return;
    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const trailerTypesById = new Map(trailerTypes.map((t) => [t.id, t]));
    const snapshotId = takeSnapshot(`Antes de guardar el plan del ${plan.date}`, 'antes');
    await container.useCases.confirmPlan.execute({ plan, trailerTypesById, partsByCode });
    log({
      action: 'PLAN_CONFIRMED',
      summary: `Plan del ${plan.date} guardado`,
      day: plan.date,
      snapshotId: snapshotId ?? undefined,
      snapshotWhen: 'antes',
    });
  },

  exportPlan: async (parts, trailerTypes, allowDraft = false) => {
    const { plan } = get();
    if (!plan) {
      throw new Error('No hay plan generado para exportar.');
    }
    const partsByCode = new Map(parts.map((p) => [p.code, p]));
    const trailerTypesById = new Map(trailerTypes.map((t) => [t.id, t]));
    const snapshotId = takeSnapshot(`Antes de exportar el plan del ${plan.date}`, 'antes');
    const blob = await container.useCases.exportPlan.execute({
      plan,
      trailerTypesById,
      partsByCode,
      allowInvalidDraft: allowDraft,
    });
    log({
      action: 'PLAN_EXPORTED',
      summary: `Plan del ${plan.date} exportado a Excel`,
      day: plan.date,
      snapshotId: snapshotId ?? undefined,
      snapshotWhen: 'antes',
    });
    return blob;
  },
};
});

// ---------------------------------------------------------------------------
// Persistencia: escritura con debounce de los campos guardados. Las rehidrataciones (al
// crear el store o tras restaurar) no escriben: el estado viene del storage.
// ---------------------------------------------------------------------------

const planWriter = createDebouncedWriter(() => {
  writeVersioned(PLAN_STATE_KEY, PLAN_STATE_VERSION, persistedSlice(usePlanStore.getState()));
});

usePlanStore.subscribe((state, prev) => {
  if (isHydrating()) return;
  if (PERSISTED_FIELDS.some((f) => state[f] !== prev[f])) planWriter.schedule();
});

registerRehydrator('usePlanStore', () => {
  planWriter.cancel();
  usePlanStore.setState({ ...defaultPlanData(), ...loadPersistedPlanData() });
});

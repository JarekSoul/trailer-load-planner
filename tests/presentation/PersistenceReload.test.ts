/**
 * Ronda 4 · Fase A — persistencia total, memoria de cambios y "nada cambia solo".
 * "Recargar" = vi.resetModules() + volver a importar los stores (se re-crean desde localStorage).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoadPlan } from '@domain/entities';
import type { EdiOrder } from '@infrastructure/index';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({
  partCode: part,
  destinationName: dest,
  destinationId: '',
  pieces,
});

const board = (id: string): LoadPlan => ({
  id,
  date: '2026-11-30',
  trailers: [
    {
      id: 'T1',
      typeId: '53FT_SECA',
      destinationIds: ['gm-slp'],
      pallets: [
        { id: 'p1', partCode: SLP_PART, destinationId: 'gm-slp', pieces: 100, occupancy: 0.5, slotIndex: 0, locked: true },
      ],
    },
  ],
  unassigned: [],
});

/** Infraestructuras cargadas por el test: sus escritores con retraso se vacían al terminar. */
const loadedInfra: Array<{ flushAllWriters: () => void }> = [];

async function loadApp() {
  const infra = await import('@infrastructure/index');
  loadedInfra.push(infra);
  const { usePlanStore } = await import('@presentation/stores/usePlanStore');
  const { useWeeklyPlanStore } = await import('@presentation/stores/useWeeklyPlanStore');
  return { infra, usePlanStore, useWeeklyPlanStore };
}

beforeEach(() => {
  window.localStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  // Escritores pendientes de este test: vaciarlos ahora evita que escriban durante el test siguiente.
  while (loadedInfra.length) loadedInfra.pop()!.flushAllWriters();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('recargar conserva todo el estado de trabajo', () => {
  it('EDI, tablero, pedidos, deshacer del tablero, camiones, moves, deshacer del planeador y vista', async () => {
    // Lunes 30 nov (desde la Ronda 4c ningún día es de solo lectura; la fecha solo fija "hoy").
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 30, 9, 0, 0));
    // --- Sesión 1 ---
    const s1 = await loadApp();
    const demand = { [WED]: [o(SLP_PART, SLP, 1400)] };
    s1.usePlanStore.getState().setEdiSnapshot([o(SLP_PART, SLP, 100)], [o(SLP_PART, SLP, 50)], [o(SLP_PART, SLP, 90)], [
      { date: TUE, includes: [TUE], orders: [o(SLP_PART, SLP, 50)] },
    ], MON);
    s1.usePlanStore.getState().setEdiDemandByDate(demand);
    s1.usePlanStore.setState({
      date: '2026-11-30',
      truckCount: 3,
      orders: [{ date: '2026-11-30', partCode: SLP_PART, pieces: 100, destinationId: 'gm-slp' }],
      plan: board('b2'),
      history: [board('b1')],
      future: [],
      weeklySourceDay: '2026-11-30',
    });

    const w = s1.useWeeklyPlanStore.getState();
    w.init(MON);
    s1.useWeeklyPlanStore.getState().move(
      { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 1, pieces: 10 },
      { kind: 'removed' },
    );
    s1.useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 2);
    s1.useWeeklyPlanStore.getState().setView('today');
    s1.useWeeklyPlanStore.getState().selectDay(WED);
    const planBefore = JSON.parse(JSON.stringify(s1.usePlanStore.getState())) as ReturnType<typeof s1.usePlanStore.getState>;
    const weeklyBefore = structuredClone(s1.useWeeklyPlanStore.getState().plan);
    const weeklyHistoryLen = s1.useWeeklyPlanStore.getState().history.length;
    expect(weeklyBefore.trucks.length).toBeGreaterThan(0);
    expect(weeklyBefore.moves.length).toBeGreaterThan(0);
    s1.infra.flushAllWriters();
    const rawPlan = window.localStorage.getItem(s1.infra.PLAN_STATE_KEY);
    const rawUi = window.localStorage.getItem(s1.infra.WEEKLY_UI_KEY);
    expect(rawPlan).toBeTruthy();
    expect(rawUi).toBeTruthy();

    // --- Recarga ---
    vi.resetModules();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const s2 = await loadApp();
    // la rehidratación ocurre al crear los stores y no escribe nada
    expect(setItem).not.toHaveBeenCalled();

    const p = s2.usePlanStore.getState();
    expect(p.ediDemandByDate).toEqual(demand);
    expect(p.ediTodayOrders).toEqual(planBefore.ediTodayOrders);
    expect(p.ediTomorrowOrders).toEqual(planBefore.ediTomorrowOrders);
    expect(p.ediOriginalTodayOrders).toEqual(planBefore.ediOriginalTodayOrders);
    expect(p.ediUpcomingDays).toEqual(planBefore.ediUpcomingDays);
    expect(p.ediLoadedFor).toBe(MON);
    expect(p.date).toBe('2026-11-30');
    expect(p.truckCount).toBe(3);
    expect(p.orders).toEqual(planBefore.orders);
    expect(p.plan).toEqual(board('b2'));
    expect(p.history).toEqual([board('b1')]);
    expect(p.weeklySourceDay).toBe('2026-11-30');
    // deshacer del tablero funciona tras recargar
    p.undo();
    expect(s2.usePlanStore.getState().plan).toEqual(board('b1'));

    // vista del planeador antes de init
    expect(s2.useWeeklyPlanStore.getState().view).toBe('today');
    expect(s2.useWeeklyPlanStore.getState().selectedDay).toBe(WED);
    s2.useWeeklyPlanStore.getState().init(MON);
    const ws = s2.useWeeklyPlanStore.getState();
    expect(ws.plan).toEqual(weeklyBefore);
    expect(ws.history).toHaveLength(weeklyHistoryLen);
    expect(ws.selectedDay).toBe(WED);
    expect(ws.view).toBe('today');
    // init con la semana ya guardada no escribe sobre los datos
    s2.infra.flushAllWriters();
    expect(setItem.mock.calls.filter(([k]) => k === s2.infra.PLAN_STATE_KEY)).toHaveLength(1); // solo el undo
    expect(window.localStorage.getItem(s2.infra.WEEKLY_UI_KEY)).toBe(rawUi);
    expect(setItem.mock.calls.some(([k]) => String(k).startsWith('tlp.weeklyPlan.'))).toBe(false);

    // deshacer del planeador funciona tras recargar (quita los camiones; el move queda)
    s2.useWeeklyPlanStore.getState().undo();
    expect(s2.useWeeklyPlanStore.getState().plan.trucks).toHaveLength(0);
    expect(s2.useWeeklyPlanStore.getState().plan.moves).toHaveLength(1);
  });

  it('lectura defensiva: datos corruptos o de otra versión → valores por defecto, sin tronar ni escribir', async () => {
    window.localStorage.setItem('tlp.planState', '{basura');
    window.localStorage.setItem('tlp.weeklyUi', JSON.stringify({ version: 99, data: { view: 'today' } }));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { usePlanStore, useWeeklyPlanStore } = await loadApp();
    expect(usePlanStore.getState().ediDemandByDate).toEqual({});
    expect(usePlanStore.getState().plan).toBeNull();
    expect(useWeeklyPlanStore.getState().view).toBe('week');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('campos con tipo incorrecto se ignoran uno por uno', async () => {
    window.localStorage.setItem(
      'tlp.planState',
      JSON.stringify({ version: 1, savedAt: '', data: { truckCount: 'tres', ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 5)] }, orders: 'x' } }),
    );
    const { usePlanStore } = await loadApp();
    const s = usePlanStore.getState();
    expect(s.truckCount).toBe(2);
    expect(s.ediDemandByDate).toEqual({ [WED]: [o(SLP_PART, SLP, 5)] });
    expect(Array.isArray(s.orders)).toBe(true);
  });

  it('restaurar un snapshot rehidrata los stores y deja la memoria', async () => {
    const { infra, usePlanStore, useWeeklyPlanStore } = await loadApp();
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SLP_PART, SLP, 1400)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 1);
    const id = infra.takeSnapshot('punto A')!;
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 3);
    usePlanStore.getState().setEdiDemandByDate({});
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(3);
    const entriesBefore = infra.loadAuditLog().length;

    expect(infra.restoreSnapshot(id)).toBe(true);

    expect(usePlanStore.getState().ediDemandByDate).toEqual({ [WED]: [o(SLP_PART, SLP, 1400)] });
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(1);
    const log = infra.loadAuditLog();
    expect(log).toHaveLength(entriesBefore + 1);
    expect(log[0]!.action).toBe('SNAPSHOT_RESTORED');
  });
});

describe('EDI nuevo nunca pisa lo acomodado', () => {
  it('conserva camiones, moves y tablero; snapshot del EDI previo y entrada con diff', async () => {
    const { infra, usePlanStore, useWeeklyPlanStore } = await loadApp();
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SLP_PART, SLP, 1400)] });
    usePlanStore.setState({ plan: board('tablero'), history: [], future: [] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 1);
    useWeeklyPlanStore.getState().move(
      { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 1, pieces: 10 },
      { kind: 'removed' },
    );
    const weeklyBefore = structuredClone(useWeeklyPlanStore.getState().plan);
    const savedWeekRaw = window.localStorage.getItem('tlp.weeklyPlan.2026-11-30');

    const entry = usePlanStore.getState().applyEdi({
      todayIso: '2026-11-30',
      dailyOrders: [{ date: '2026-11-30', partCode: SLP_PART, pieces: 30, destinationId: 'gm-slp' }],
      todayOrders: [o(SLP_PART, SLP, 30)],
      tomorrowOrders: [],
      originalTodayOrders: [o(SLP_PART, SLP, 30)],
      upcomingDays: [],
      loadedFor: MON,
      demandByDate: { [WED]: [o(SLP_PART, SLP, 600)] },
      fileNames: ['edi.csv'],
      advancedPieces: 0,
    });

    // tablero y planeador intactos
    expect(usePlanStore.getState().plan).toEqual(board('tablero'));
    expect(useWeeklyPlanStore.getState().plan).toEqual(weeklyBefore);
    expect(window.localStorage.getItem('tlp.weeklyPlan.2026-11-30')).toBe(savedWeekRaw);
    // la demanda sí se reemplaza
    expect(usePlanStore.getState().ediDemandByDate).toEqual({ [WED]: [o(SLP_PART, SLP, 600)] });
    // entrada con diff y snapshot previo
    expect(entry).toMatchObject({ origin: 'edi', action: 'EDI_UPLOADED', snapshotWhen: 'antes' });
    expect(entry.diff).toMatchObject({
      changes: [{ day: WED, partCode: SLP_PART, destination: SLP, before: 1400, after: 600 }],
    });
    const snap = infra.getSnapshot(entry.snapshotId!)!;
    const prevState = JSON.parse(snap.state[infra.PLAN_STATE_KEY]!);
    expect(prevState.data.ediDemandByDate).toEqual({ [WED]: [o(SLP_PART, SLP, 1400)] });
  });
});

describe('memoria de cambios: cada acción manual deja entrada', () => {
  it('planeador: camiones, quitar, adelantar, pasar a hoy, deshacer', async () => {
    const { infra, usePlanStore, useWeeklyPlanStore } = await loadApp();
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SLP_PART, SLP, 1400)] });
    const w = () => useWeeklyPlanStore.getState();
    w().init(MON);
    w().move({ kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 1, pieces: 10 }, { kind: 'removed' });
    expect(infra.loadAuditLog()[0]).toMatchObject({ origin: 'planeador', action: 'LOAD_REMOVED' });
    expect(infra.loadAuditLog()[0]!.summary).toContain('10 pzs');

    w().setTruckCount(WED, SLP_ROUTE, 1);
    expect(infra.loadAuditLog()[0]).toMatchObject({
      origin: 'planeador',
      action: 'TRUCK_COUNT_CHANGED',
      day: WED,
      week: '2026-11-30',
      before: 0,
      after: 1,
    });

    w().setTruckCount(TUE, SLP_ROUTE, 1);
    const tueTruck = w().plan.trucks.find((t) => t.day === TUE)!;
    const wedTruck = w().plan.trucks.find((t) => t.day === WED)!;
    w().move({ kind: 'line', truckId: wedTruck.id, lineId: wedTruck.lines[0]!.id, pallets: 1, pieces: 20 }, { kind: 'truck', truckId: tueTruck.id }, { allowOverCapacity: true });
    expect(infra.loadAuditLog()[0]).toMatchObject({ action: 'LOAD_ADVANCED' });

    w().addTruckAndMove(MON, SLP_ROUTE, { kind: 'line', truckId: wedTruck.id, lineId: wedTruck.lines[0]!.id, pallets: 1, pieces: 20 }, { allowOverCapacity: true });
    expect(infra.loadAuditLog()[0]).toMatchObject({ action: 'PASSED_TO_TODAY', day: MON });

    w().undo();
    expect(infra.loadAuditLog()[0]).toMatchObject({ action: 'UNDO', origin: 'planeador' });
  });

  it('un movimiento rechazado no deja entrada', async () => {
    const { infra, useWeeklyPlanStore } = await loadApp();
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().move({ kind: 'line', truckId: 'x', lineId: 'y', pallets: 1 }, { kind: 'removed' });
    expect(infra.loadAuditLog()).toHaveLength(0);
  });

  it('tablero de Plan del día: mover tarima y deshacer', async () => {
    const { infra, usePlanStore } = await loadApp();
    const { DEFAULT_TRAILER_TYPES } = await import('@domain/entities');
    usePlanStore.setState({ plan: board('b'), history: [], future: [] });
    usePlanStore.getState().movePallet('p1', 'UNASSIGNED', undefined, [], DEFAULT_TRAILER_TYPES);
    expect(infra.loadAuditLog()[0]).toMatchObject({ origin: 'plan-diario', action: 'BOARD_PALLET_MOVED' });
    usePlanStore.getState().undo();
    expect(infra.loadAuditLog()[0]).toMatchObject({ origin: 'plan-diario', action: 'UNDO' });
  });
});

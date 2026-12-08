/**
 * Ronda 4 · Fase B — sincronía en vivo Plan del día (tablero) ↔ Planeador semanal.
 * Cada prueba arranca con módulos nuevos (como recargar la app) y lunes 30 nov 2026, 9:00.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TRAILER_TYPES, type Destination, type PartNumber } from '@domain/entities';
import type { EdiOrder } from '@infrastructure/index';

const MON = '20261130';
const WED = '20261202';
const MON_ISO = '2026-11-30';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const P1 = '26456296';
const P2 = '26456297';
const SPRING = 'GM SPRINGHILL';
const SPRING_PART = '84000001';
const WEEKLY_KEY = 'tlp.weeklyPlan.2026-11-30';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const part = (code: string, ppp: number, ppt: number): PartNumber => ({
  code,
  description: code,
  color: '#2563eb',
  fillRule: { palletsPerFullTrailer: ppt, piecesPerFullTrailer: ppp * ppt, stackable: false },
});
const parts = [part(P1, 25, 56), part(P2, 25, 56), part(SPRING_PART, 18, 52)];
const destinations: Destination[] = [
  { id: 'gm-slp', name: SLP, unloadOrder: 1 },
  { id: 'gm-spring', name: SPRING, unloadOrder: 2 },
];

async function loadApp() {
  const infra = await import('@infrastructure/index');
  const { usePlanStore } = await import('@presentation/stores/usePlanStore');
  const { useWeeklyPlanStore } = await import('@presentation/stores/useWeeklyPlanStore');
  const { useCatalogStore } = await import('@presentation/stores/useCatalogStore');
  await import('@presentation/stores/boardWeeklySync');
  useCatalogStore.setState({ parts, destinations, trailerTypes: DEFAULT_TRAILER_TYPES, loaded: true });
  return { infra, usePlanStore, useWeeklyPlanStore, useCatalogStore };
}

type App = Awaited<ReturnType<typeof loadApp>>;

/** Lunes: P1 100 pzs y P2 50 pzs a SLP; miércoles 200 de P1. Dos camiones el lunes; tablero ligado. */
async function linkedMonday(demand: Record<string, EdiOrder[]> = { [MON]: [o(P1, SLP, 100), o(P2, SLP, 50)], [WED]: [o(P1, SLP, 200)] }) {
  const app = await loadApp();
  app.usePlanStore.getState().setEdiDemandByDate(demand);
  app.useWeeklyPlanStore.getState().init(MON);
  app.useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 2);
  await app.usePlanStore.getState().loadFromWeekly(MON, parts, destinations, DEFAULT_TRAILER_TYPES);
  return app;
}

const boardPieces = (app: App, trailerIdx: number, partCode: string) =>
  app.usePlanStore.getState().plan!.trailers[trailerIdx]!.pallets.filter((p) => p.partCode === partCode).reduce((s, p) => s + p.pieces, 0);
const truckPieces = (app: App, truckIdx: number, partCode: string) => {
  const trucks = app.useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === MON);
  return trucks[truckIdx]!.lines.filter((l) => l.partCode === partCode).reduce((s, l) => s + l.pieces, 0);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 9, 0, 0));
  window.localStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ligado: cada trailer sabe su camión', () => {
  it('"Tomar del planeador" pone weeklyTruckId en cada trailer y se conserva al recargar', async () => {
    const app = await linkedMonday();
    const trucks = app.useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === MON);
    const board = app.usePlanStore.getState().plan!;
    expect(board.trailers.map((t) => t.weeklyTruckId)).toEqual(trucks.map((t) => t.id));

    app.infra.flushAllWriters();
    vi.resetModules();
    const again = await loadApp();
    expect(again.usePlanStore.getState().plan!.trailers.map((t) => t.weeklyTruckId)).toEqual(trucks.map((t) => t.id));
  });
});

describe('Planeador → Plan del día', () => {
  it('un cambio en el planeador aparece en el tablero y conserva el acomodo de lo que no cambió', async () => {
    const app = await linkedMonday();
    const p2Ids = app.usePlanStore.getState().plan!.trailers[0]!.pallets.filter((p) => p.partCode === P2).map((p) => p.id);
    expect(p2Ids.length).toBeGreaterThan(0);
    const truck1 = app.useWeeklyPlanStore.getState().plan.trucks.find((t) => t.day === MON)!;

    // Adelanta 50 pzs del miércoles al camión 1 del lunes.
    const r = app.useWeeklyPlanStore
      .getState()
      .move({ kind: 'pending', day: WED, partCode: P1, gmDestination: SLP, pallets: 2, pieces: 50 }, { kind: 'truck', truckId: truck1.id });
    expect(r.ok).toBe(true);

    expect(boardPieces(app, 0, P1)).toBe(150);
    // P2 no cambió: mismas tarimas (mismo acomodo)
    expect(app.usePlanStore.getState().plan!.trailers[0]!.pallets.filter((p) => p.partCode === P2).map((p) => p.id)).toEqual(p2Ids);
    expect(app.usePlanStore.getState().orders.find((x) => x.partCode === P1)!.pieces).toBe(150);
  });

  it('agregar un camión en el planeador agrega su trailer al tablero', async () => {
    const app = await linkedMonday();
    app.useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 3);
    const trucks = app.useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === MON);
    expect(app.usePlanStore.getState().plan!.trailers.map((t) => t.weeklyTruckId)).toEqual(trucks.map((t) => t.id));
  });

  it('un cambio en otro día no toca el tablero', async () => {
    const app = await linkedMonday();
    const before = app.usePlanStore.getState().plan;
    app.useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 1);
    expect(app.usePlanStore.getState().plan).toBe(before);
  });
});

describe('Plan del día → Planeador', () => {
  it('mover tarimas entre trailers cambia los camiones del planeador (mismo día: sin moves)', async () => {
    const app = await linkedMonday();
    const board = app.usePlanStore.getState().plan!;
    const t2 = board.trailers[1]!;
    const pallet = board.trailers[0]!.pallets.find((p) => p.partCode === P1)!;
    const res = app.usePlanStore.getState().movePallet(pallet.id, t2.id, undefined, parts, DEFAULT_TRAILER_TYPES);
    expect(res.ok).toBe(true);
    expect(truckPieces(app, 0, P1)).toBe(100 - pallet.pieces);
    expect(truckPieces(app, 1, P1)).toBe(pallet.pieces);
    const line = app.useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === MON)[1]!.lines[0]!;
    expect(line.pinned).toBe(true);
    expect(app.useWeeklyPlanStore.getState().plan.moves).toEqual([]);
  });

  it('cambiar el número de trailers en el tablero agrega/quita camiones del planeador', async () => {
    const app = await linkedMonday();
    expect(app.usePlanStore.getState().setTruckCount(3).ok).toBe(true);
    const monTrucks = () => app.useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === MON);
    expect(monTrucks()).toHaveLength(3);
    expect(app.usePlanStore.getState().plan!.trailers.map((t) => t.weeklyTruckId)).toEqual(monTrucks().map((t) => t.id));
    expect(monTrucks()[2]!.routeKey).toBe(SLP_ROUTE);

    // Bajar a 1: el camión 2 (con P1 movido) se quita y su carga queda pendiente / Sin asignar
    const board = app.usePlanStore.getState().plan!;
    const pallet = board.trailers[0]!.pallets.find((p) => p.partCode === P1)!;
    app.usePlanStore.getState().movePallet(pallet.id, board.trailers[1]!.id, undefined, parts, DEFAULT_TRAILER_TYPES);
    app.usePlanStore.getState().setTruckCount(1);
    expect(monTrucks()).toHaveLength(1);
    expect(app.usePlanStore.getState().plan!.unassigned.map((p) => p.id)).toContain(pallet.id);
    expect(truckPieces(app, 0, P1)).toBe(100 - pallet.pieces);
  });

  it('agregar parte en el tablero aparece en el planeador y crea los moves de adelanto con aviso', async () => {
    const app = await linkedMonday();
    const res = app.usePlanStore.getState().addOrder({ date: MON_ISO, partCode: P1, pieces: 50, destinationId: 'gm-slp' });
    expect(res.ok).toBe(true);
    expect(res.ok && res.notice).toMatch(/Se adelantaron 50 pzs de MIÉ 2/);
    const w = app.useWeeklyPlanStore.getState().plan;
    expect(w.trucks.filter((t) => t.day === MON).reduce((s, t) => s + t.lines.filter((l) => l.partCode === P1).reduce((a, l) => a + l.pieces, 0), 0)).toBe(150);
    expect(w.moves).toEqual([expect.objectContaining({ fromDay: WED, toDay: MON, pieces: 50, partCode: P1 })]);
    // El adelanto quedó en la memoria de la acción
    const entry = app.infra.loadAuditLog()[0]!;
    expect(entry.action).toBe('SHIPMENT_ADDED');
    expect(entry.details).toMatch(/Se adelantaron 50 pzs de MIÉ 2/);
  });

  it('Springhill / Factory Zero: lo agregado queda como sobra con aviso, sin adelantar', async () => {
    const app = await linkedMonday({ [MON]: [o(SPRING_PART, SPRING, 18)], [WED]: [o(SPRING_PART, SPRING, 36)] });
    app.useWeeklyPlanStore.getState().setTruckCount(MON, 'SPRINGHILL_FACTORY_ZERO', 1);
    await app.usePlanStore.getState().loadFromWeekly(MON, parts, destinations, DEFAULT_TRAILER_TYPES);
    const res = app.usePlanStore.getState().addOrder({ date: MON_ISO, partCode: SPRING_PART, pieces: 18, destinationId: 'gm-spring' });
    expect(res.ok && res.notice).toMatch(/no se adelanta/i);
    expect(app.useWeeklyPlanStore.getState().plan.moves).toEqual([]);
  });

  it('un trailer ligado no mezcla rutas: se rechaza sin cambiar nada', async () => {
    const app = await linkedMonday({ [MON]: [o(P1, SLP, 100), o(SPRING_PART, SPRING, 18)] });
    app.useWeeklyPlanStore.getState().setTruckCount(MON, 'SPRINGHILL_FACTORY_ZERO', 1);
    await app.usePlanStore.getState().loadFromWeekly(MON, parts, destinations, DEFAULT_TRAILER_TYPES);
    const board = app.usePlanStore.getState().plan!;
    const spring = board.trailers.find((t) => t.pallets.some((p) => p.partCode === SPRING_PART))!;
    const slp = board.trailers.find((t) => t.pallets.some((p) => p.partCode === P1))!;
    const res = app.usePlanStore.getState().movePallet(spring.pallets[0]!.id, slp.id, undefined, parts, DEFAULT_TRAILER_TYPES);
    expect(res).toEqual({ ok: false, reason: 'Ese camión va a otra ruta' });
    expect(app.usePlanStore.getState().plan).toBe(board);
  });
});

describe('sin bucles y un solo paso', () => {
  it('cada acción escribe el plan semanal una vez, deja una entrada de memoria y un paso de deshacer en cada lado', async () => {
    const app = await linkedMonday();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const weeklyWrites = () => setItem.mock.calls.filter(([k]) => k === WEEKLY_KEY).length;
    let boardSets = 0;
    let weeklySets = 0;
    const un1 = app.usePlanStore.subscribe((s, p) => {
      if (s.plan !== p.plan) boardSets += 1;
    });
    const un2 = app.useWeeklyPlanStore.subscribe((s, p) => {
      if (s.plan !== p.plan) weeklySets += 1;
    });
    const memBefore = app.infra.loadAuditLog().length;
    const hBoard = app.usePlanStore.getState().history.length;
    const hWeekly = app.useWeeklyPlanStore.getState().history.length;

    // Desde el tablero
    const board = app.usePlanStore.getState().plan!;
    const pallet = board.trailers[0]!.pallets.find((p) => p.partCode === P1)!;
    app.usePlanStore.getState().movePallet(pallet.id, board.trailers[1]!.id, undefined, parts, DEFAULT_TRAILER_TYPES);
    expect(weeklyWrites()).toBe(1);
    expect(boardSets).toBe(1);
    expect(weeklySets).toBe(1);
    expect(app.infra.loadAuditLog().length).toBe(memBefore + 1);
    expect(app.usePlanStore.getState().history.length).toBe(hBoard + 1);
    expect(app.useWeeklyPlanStore.getState().history.length).toBe(hWeekly + 1);

    // Desde el planeador
    const truck1 = app.useWeeklyPlanStore.getState().plan.trucks.find((t) => t.day === MON)!;
    app.useWeeklyPlanStore
      .getState()
      .move({ kind: 'pending', day: WED, partCode: P1, gmDestination: SLP, pallets: 1, pieces: 25 }, { kind: 'truck', truckId: truck1.id });
    expect(weeklyWrites()).toBe(2);
    expect(boardSets).toBe(2);
    expect(weeklySets).toBe(2);
    expect(app.infra.loadAuditLog().length).toBe(memBefore + 2);
    expect(app.infra.loadAuditLog()[0]!.details).toMatch(/también en Plan del día/);
    un1();
    un2();
  });

  it('un deshacer revierte las dos pantallas (desde el tablero y desde el planeador), y rehacer también', async () => {
    const app = await linkedMonday();
    const board0 = app.usePlanStore.getState().plan!;
    const weekly0 = app.useWeeklyPlanStore.getState().plan;

    app.usePlanStore.getState().addOrder({ date: MON_ISO, partCode: P1, pieces: 50, destinationId: 'gm-slp' });
    const board1 = app.usePlanStore.getState().plan!;
    const weekly1 = app.useWeeklyPlanStore.getState().plan;
    expect(weekly1.moves).toHaveLength(1);

    app.usePlanStore.getState().undo();
    expect(app.usePlanStore.getState().plan).toEqual(board0);
    expect(app.useWeeklyPlanStore.getState().plan).toEqual(weekly0);
    expect(JSON.parse(window.localStorage.getItem(WEEKLY_KEY)!)).toEqual(weekly0);

    app.useWeeklyPlanStore.getState().redo();
    expect(app.usePlanStore.getState().plan).toEqual(board1);
    expect(app.useWeeklyPlanStore.getState().plan).toEqual(weekly1);

    app.useWeeklyPlanStore.getState().undo();
    expect(app.usePlanStore.getState().plan).toEqual(board0);
    expect(app.useWeeklyPlanStore.getState().plan).toEqual(weekly0);
    expect(app.infra.loadAuditLog()[0]!.summary).toBe('Deshacer en el planeador (también en Plan del día)');
  });
});

describe('días descargados (sin bloqueos) y "nada cambia solo"', () => {
  it('Ronda 4c: día descargado sigue editable en tablero y planeador, sincronizado y con deshacer', async () => {
    const app = await linkedMonday();
    const c = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };
    app.infra.saveDownloadedGmPlan(MON_ISO, c, c, [
      {
        sn: 1,
        customer: 'GMM',
        easCustomerCode: 'PT000118',
        easCode: 'EAS',
        partCode: P1,
        lizhongCode: 'LZ',
        pieces: 100,
        deliveryDate: MON_ISO,
        trailerQty: 1,
        gmDestination: SLP,
        invoiceNo: 'GMM1',
        truckGroupKey: SLP_ROUTE,
      },
    ]);
    const weeklyBefore = app.useWeeklyPlanStore.getState().plan;
    app.useWeeklyPlanStore.getState().refreshDownloads();
    expect(app.useWeeklyPlanStore.getState().downloaded.has(MON)).toBe(true);
    // Descargar no cambia el plan (no congela camiones ni demanda).
    expect(app.useWeeklyPlanStore.getState().plan).toBe(weeklyBefore);

    // Tablero: mover una tarima entre trailers se refleja en el planeador.
    const board = app.usePlanStore.getState().plan!;
    const pallet = board.trailers[0]!.pallets[0]!;
    const res = app.usePlanStore.getState().movePallet(pallet.id, board.trailers[1]!.id, undefined, parts, DEFAULT_TRAILER_TYPES);
    expect(res.ok).toBe(true);
    expect(app.usePlanStore.getState().plan).not.toBe(board);
    expect(app.useWeeklyPlanStore.getState().plan).not.toBe(weeklyBefore);
    app.usePlanStore.getState().undo();
    expect(app.usePlanStore.getState().plan).toEqual(board);
    expect(app.useWeeklyPlanStore.getState().plan).toEqual(weeklyBefore);

    // Planeador: adelantar demanda del miércoles al camión del lunes (descargado) se permite.
    const truck = app.useWeeklyPlanStore.getState().plan.trucks.find((t) => t.day === MON)!;
    const r = app.useWeeklyPlanStore
      .getState()
      .move({ kind: 'pending', day: WED, partCode: P1, gmDestination: SLP, pallets: 1, pieces: 25 }, { kind: 'truck', truckId: truck.id });
    expect(r.ok).toBe(true);
    expect(boardPieces(app, 0, P1) + boardPieces(app, 1, P1)).toBe(125);
  });

  it('Ronda 4c: el tablero ligado a un día pasado también se edita', async () => {
    const app = await linkedMonday();
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0)); // martes: el lunes ya pasó
    const board = app.usePlanStore.getState().plan!;
    const pallet = board.trailers[0]!.pallets[0]!;
    const res = app.usePlanStore.getState().movePallet(pallet.id, board.trailers[1]!.id, undefined, parts, DEFAULT_TRAILER_TYPES);
    expect(res.ok).toBe(true);
    expect(app.usePlanStore.getState().addOrder({ date: MON_ISO, partCode: P1, pieces: 25, destinationId: 'gm-slp' }).ok).toBe(true);
  });

  it('init, rehidratación y carga de EDI no disparan la sincronía', async () => {
    const app = await linkedMonday();
    const board = app.usePlanStore.getState().plan;
    const weekly = app.useWeeklyPlanStore.getState().plan;
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    app.useWeeklyPlanStore.getState().init(MON);
    app.useWeeklyPlanStore.getState().syncDemand({ [MON]: [o(P1, SLP, 999)] });
    app.usePlanStore.getState().applyEdi({
      todayIso: MON_ISO,
      dailyOrders: [],
      todayOrders: [],
      tomorrowOrders: [],
      originalTodayOrders: [],
      upcomingDays: [],
      loadedFor: MON,
      demandByDate: { [MON]: [o(P1, SLP, 999)] },
      fileNames: ['x.csv'],
      advancedPieces: 0,
    });
    expect(app.usePlanStore.getState().plan).toBe(board);
    expect(app.useWeeklyPlanStore.getState().plan.trucks).toEqual(weekly.trucks);
    expect(setItem.mock.calls.filter(([k]) => k === WEEKLY_KEY)).toHaveLength(0);

    app.infra.flushAllWriters();
    app.infra.rehydrateAll();
    expect(app.usePlanStore.getState().plan).toEqual(board);
    expect(app.useWeeklyPlanStore.getState().plan.trucks).toEqual(weekly.trucks);
  });
});

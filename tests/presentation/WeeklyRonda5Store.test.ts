/**
 * Ronda 5 (store): "+ Agregar pieza" y la vista "Días" (planear la semana día por día).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelAllWriters, loadAuditLog, type EdiOrder } from '@infrastructure/index';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { planViewDay, useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });

const initialWeekly = useWeeklyPlanStore.getState();

beforeEach(() => {
  cancelAllWriters(); // escritores pendientes de la prueba anterior no deben pisar este localStorage
  localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

describe('addPiece (+ Agregar pieza)', () => {
  it('sin camión ese día: agrega camión y la pieza en un solo paso de deshacer y deja memoria', () => {
    useWeeklyPlanStore.getState().init(MON);
    const r = useWeeklyPlanStore.getState().addPiece(TUE, 'ORION', null, 'x9', 'ORION', 40);
    expect(r).toBe(true);
    const s = useWeeklyPlanStore.getState();
    const trucks = s.plan.trucks.filter((t) => t.day === TUE && t.routeKey === 'ORION');
    expect(trucks).toHaveLength(1);
    expect(trucks[0]!.lines.map((l) => [l.partCode, l.pieces, l.extra])).toEqual([['X9', 40, true]]);
    expect(s.history).toHaveLength(1);
    const entry = loadAuditLog().find((e) => e.action === 'PIECE_ADDED');
    expect(entry?.summary).toContain('X9');
    expect(entry?.summary).toContain('Orion');
    s.undo();
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(0);
  });

  it('en un camión existente: cubre pendiente del día y el resto es extra', () => {
    usePlanStore.getState().setEdiDemandByDate({ [MON]: [o('A1', 'GM FORT WAYNE', 30)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(MON, 'FORT_WAYNE', 1);
    const truckId = useWeeklyPlanStore.getState().plan.trucks[0]!.id;
    // el camión ya se llevó las 30 del pendiente: lo que se agrega es extra
    useWeeklyPlanStore.getState().addPiece(MON, 'FORT_WAYNE', truckId, 'A1', 'GM FORT WAYNE', 10);
    const t = useWeeklyPlanStore.getState().plan.trucks[0]!;
    expect(t.lines.map((l) => [l.pieces, l.extra])).toEqual([
      [30, false],
      [10, true],
    ]);
  });

  it('piezas inválidas no cambian nada', () => {
    useWeeklyPlanStore.getState().init(MON);
    expect(useWeeklyPlanStore.getState().addPiece(MON, 'ORION', null, 'X', 'ORION', 0)).toBe(false);
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(0);
    expect(useWeeklyPlanStore.getState().history).toHaveLength(0);
  });
});

describe('vista Días', () => {
  it('por omisión muestra hoy; elegir un día lo conserva al cambiar de vista y de semana (mismo día de la semana)', () => {
    useWeeklyPlanStore.getState().init(MON);
    const st = () => useWeeklyPlanStore.getState();
    st().setView('days');
    expect(st().view).toBe('days');
    expect(planViewDay(st())).toBe(MON);
    st().setPlanDay(WED);
    expect(planViewDay(st())).toBe(WED);
    st().setView('week');
    st().setView('days');
    expect(planViewDay(st())).toBe(WED);
    st().goToWeek(-1);
    expect(planViewDay(st())).toBe('20261125'); // miércoles de la semana anterior
    st().goToWeek(0);
    expect(planViewDay(st())).toBe(WED);
  });
});

describe('vista Días: recargar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('se guarda la vista y el día elegido', async () => {
    cancelAllWriters();
    vi.resetModules();
    localStorage.clear();
    const a = await import('@presentation/stores/useWeeklyPlanStore');
    const infra = await import('@infrastructure/index');
    a.useWeeklyPlanStore.getState().init(MON);
    a.useWeeklyPlanStore.getState().setView('days');
    a.useWeeklyPlanStore.getState().setPlanDay(TUE);
    infra.flushAllWriters();
    vi.resetModules();
    const b = await import('@presentation/stores/useWeeklyPlanStore');
    b.useWeeklyPlanStore.getState().init(MON);
    expect(b.useWeeklyPlanStore.getState().view).toBe('days');
    expect(b.planViewDay(b.useWeeklyPlanStore.getState())).toBe(TUE);
  });
});

describe('sincronía con Plan del día', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('agregar una pieza de Orion hoy aparece en el tablero y un deshacer la quita de los dos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 30, 9, 0, 0));
    vi.resetModules();
    localStorage.clear();
    const { DEFAULT_TRAILER_TYPES } = await import('@domain/entities');
    const { usePlanStore: plan } = await import('@presentation/stores/usePlanStore');
    const { useWeeklyPlanStore: weekly } = await import('@presentation/stores/useWeeklyPlanStore');
    const { useCatalogStore } = await import('@presentation/stores/useCatalogStore');
    await import('@presentation/stores/boardWeeklySync');
    const destinations = [{ id: 'gm-slp', name: 'GM SAN LUIS P', unloadOrder: 1 }];
    useCatalogStore.setState({ parts: [], destinations, trailerTypes: DEFAULT_TRAILER_TYPES, loaded: true });
    plan.getState().setEdiDemandByDate({ [MON]: [o('26456296', 'GM SAN LUIS P', 100)] });
    weekly.getState().init(MON);
    weekly.getState().setTruckCount(MON, 'SAN_LUIS_POTOSI', 1);
    await plan.getState().loadFromWeekly(MON, [], destinations, DEFAULT_TRAILER_TYPES);
    expect(plan.getState().plan!.trailers).toHaveLength(1);

    weekly.getState().addPiece(MON, 'ORION', null, 'X9', 'ORION', 40);
    const board = plan.getState().plan!;
    expect(board.trailers).toHaveLength(2);
    const orion = board.trailers.find((t) => t.pallets.some((p) => p.partCode === 'X9'))!;
    expect(orion.pallets.reduce((s, p) => s + p.pieces, 0)).toBe(40);
    expect(orion.looseLoad).toBe(true);

    weekly.getState().undo();
    expect(plan.getState().plan!.trailers).toHaveLength(1);
  });
});

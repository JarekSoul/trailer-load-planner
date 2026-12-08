import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoadValidator } from '@domain/index';
import { DEFAULT_TRAILER_TYPES, type Destination, type PartNumber } from '@domain/entities';
import { emptyPlan, type WeeklyLine } from '@infrastructure/weekly/WeeklyPlanModel';
import { saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { usePlanStore } from '@presentation/stores/usePlanStore';

const part = (code: string): PartNumber => ({
  code,
  description: code,
  color: '#2563eb',
  fillRule: { palletsPerFullTrailer: 26, piecesPerFullTrailer: 13000, stackable: false },
});
const parts = [part('NP-A'), part('NP-B')];
const destinations: Destination[] = [
  { id: 'gm-silao', name: 'GM SILAO', unloadOrder: 1 },
  { id: 'gm-ramos', name: 'GM RAMOS', unloadOrder: 2 },
];
const line = (partCode: string, gmDestination: string, pieces: number, pallets: number): WeeklyLine => ({
  id: `l-${partCode}`,
  partCode,
  gmDestination,
  pieces,
  pallets,
  pinned: false,
  extra: false,
});
const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];

describe('usePlanStore.loadFromWeekly', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 0));
    window.localStorage.clear();
    usePlanStore.setState({ plan: null, history: [], future: [], weeklySourceDay: '', truckCount: 5 });
  });
  afterEach(() => vi.useRealTimers());

  it('pone pedidos y camiones del día y fija cada tarima en el trailer de su camión', async () => {
    // Las dos partes caben en un solo trailer: autoPlan las juntaría; el planeador las separa.
    saveWeeklyPlan({
      ...emptyPlan('2026-11-30', DAYS),
      trucks: [
        { id: 't1', day: '20261130', routeKey: 'R1', trailerTypeId: '53FT_SECA', lines: [line('NP-B', 'GM RAMOS', 1000, 2)] },
        { id: 't2', day: '20261130', routeKey: 'R2', trailerTypeId: '53FT_SECA', lines: [line('NP-A', 'GM SILAO', 1500, 3)] },
        { id: 't3', day: '20261201', routeKey: 'R2', trailerTypeId: '53FT_SECA', lines: [line('NP-A', 'GM SILAO', 500, 1)] },
      ],
    });

    const res = await usePlanStore
      .getState()
      .loadFromWeekly('20261130', parts, destinations, DEFAULT_TRAILER_TYPES);

    const s = usePlanStore.getState();
    expect(res).toEqual({ unplaced: 0, mixedTrailerTypes: false, trailerTypeName: 'Caja seca 53 ft' });
    expect(s.date).toBe('2026-11-30');
    expect(s.truckCount).toBe(2);
    expect(s.weeklySourceDay).toBe('2026-11-30');
    expect(s.orders).toEqual([
      { date: '2026-11-30', partCode: 'NP-B', pieces: 1000, destinationId: 'gm-ramos' },
      { date: '2026-11-30', partCode: 'NP-A', pieces: 1500, destinationId: 'gm-silao' },
    ]);
    const [t1, t2] = s.plan!.trailers;
    expect(t1!.pallets.map((p) => p.partCode)).toEqual(['NP-B', 'NP-B']);
    expect(t2!.pallets.map((p) => p.partCode)).toEqual(['NP-A', 'NP-A', 'NP-A']);
    expect([...t1!.pallets, ...t2!.pallets].every((p) => p.locked)).toBe(true);
    expect(s.plan!.unassigned).toHaveLength(0);
  });

  it('cuenta las tarimas que no se pudieron acomodar igual (parte fuera del catálogo)', async () => {
    saveWeeklyPlan({
      ...emptyPlan('2026-11-30', DAYS),
      trucks: [
        {
          id: 't1',
          day: '20261130',
          routeKey: 'R1',
          trailerTypeId: '53FT_SECA',
          lines: [line('NP-A', 'GM SILAO', 1000, 2), line('NP-X', 'GM SILAO', 100, 1)],
        },
      ],
    });
    const { unplaced } = await usePlanStore
      .getState()
      .loadFromWeekly('20261130', parts, destinations, DEFAULT_TRAILER_TYPES);
    expect(unplaced).toBe(1);
    expect(usePlanStore.getState().plan!.trailers[0]!.pallets.map((p) => p.partCode)).toEqual(['NP-A', 'NP-A']);
  });

  it('no sobrecarga un trailer: lo que no cabe cuenta como no acomodado y se queda donde lo puso autoPlan', async () => {
    saveWeeklyPlan({
      ...emptyPlan('2026-11-30', DAYS),
      trucks: [
        // 30 tarimas de NP-A en un camión de 26 (rutas reales: desde la Ronda 5 una ruta sin regla es carga suelta)
        { id: 't1', day: '20261130', routeKey: 'SILAO', trailerTypeId: '53FT_SECA', lines: [line('NP-A', 'GM SILAO', 15000, 30)] },
        { id: 't2', day: '20261130', routeKey: 'RAMOS', trailerTypeId: '53FT_SECA', lines: [line('NP-B', 'GM RAMOS', 1000, 2)] },
      ],
    });
    const res = await usePlanStore
      .getState()
      .loadFromWeekly('20261130', parts, destinations, DEFAULT_TRAILER_TYPES);

    const plan = usePlanStore.getState().plan!;
    expect(res.unplaced).toBe(4);
    expect(plan.trailers[0]!.pallets).toHaveLength(26);
    expect(plan.trailers[0]!.pallets.every((p) => p.partCode === 'NP-A' && p.locked)).toBe(true);
    // Las 4 que sobraron siguen en el trailer 2 (donde las puso autoPlan), sin fijar
    const leftovers = plan.trailers[1]!.pallets.filter((p) => p.partCode === 'NP-A');
    expect(leftovers).toHaveLength(4);
    expect(leftovers.every((p) => !p.locked)).toBe(true);
    const validation = LoadValidator.validateLoadPlan(
      plan,
      new Map(DEFAULT_TRAILER_TYPES.map((t) => [t.id, t])),
      new Map(parts.map((p) => [p.code, p])),
    );
    expect(validation.valid).toBe(true);
  });

  it('avisa si los camiones del día traen tipos de remolque distintos', async () => {
    saveWeeklyPlan({
      ...emptyPlan('2026-11-30', DAYS),
      trucks: [
        { id: 't1', day: '20261130', routeKey: 'R1', trailerTypeId: '48FT_SECA', lines: [line('NP-B', 'GM RAMOS', 1000, 2)] },
        { id: 't2', day: '20261130', routeKey: 'R2', trailerTypeId: '53FT_SECA', lines: [line('NP-A', 'GM SILAO', 1500, 3)] },
      ],
    });
    const res = await usePlanStore
      .getState()
      .loadFromWeekly('20261130', parts, destinations, DEFAULT_TRAILER_TYPES);
    expect(res.mixedTrailerTypes).toBe(true);
    expect(res.trailerTypeName).toBe('Caja seca 48 ft');
    expect(usePlanStore.getState().trailerTypeId).toBe('48FT_SECA');
  });

  it('setOrders, EDI y plan guardado limpian el origen semanal', () => {
    usePlanStore.setState({ weeklySourceDay: '2026-11-30' });
    usePlanStore.getState().setOrders([]);
    expect(usePlanStore.getState().weeklySourceDay).toBe('');
    usePlanStore.setState({ weeklySourceDay: '2026-11-30' });
    usePlanStore.getState().setEdiSnapshot([], []);
    expect(usePlanStore.getState().weeklySourceDay).toBe('');
  });
});

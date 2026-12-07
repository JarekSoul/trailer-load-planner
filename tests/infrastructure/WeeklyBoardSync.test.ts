/**
 * Ronda 4 · Fase B — sincronía pura tablero ↔ planeador.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRAILER_TYPES, type Destination, type LoadPlan } from '@domain/entities';
import {
  boardFromWeekly,
  boardRouteConflicts,
  weeklyFromBoard,
  type BoardSyncCatalog,
} from '@infrastructure/weekly/WeeklyBoardSync';
import { effectiveDemand, emptyPlan, type DemandItem, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const DAYS = [MON, TUE, WED, '20261203', '20261204', '20261205'];
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SILAO = 'GM SILAO';
const SPRING = 'GM SPRINGHILL';
const SPRING_PART = '84000001';

const destinations: Destination[] = [
  { id: 'gm-slp', name: SLP },
  { id: 'gm-silao', name: SILAO },
  { id: 'gm-spring', name: SPRING },
];
const catalog: BoardSyncCatalog = { parts: [], destinations, trailerTypes: DEFAULT_TRAILER_TYPES };

const item = (partCode: string, gm: string, routeKey: string, pieces: number, dueDay: string): DemandItem => ({
  partCode,
  gmDestination: gm,
  routeKey,
  pieces,
  dueDay,
});

function weeklyWith(trucks: WeeklyPlan['trucks']): WeeklyPlan {
  return { ...emptyPlan('2026-11-30', DAYS), trucks };
}

const slpLine = (id: string, pieces: number) => ({
  id,
  partCode: SLP_PART,
  gmDestination: SLP,
  pieces,
  pallets: Math.ceil(pieces / 25),
  pinned: true,
  extra: false,
});

describe('boardFromWeekly (planeador → tablero)', () => {
  it('arma un trailer por camión con weeklyTruckId y tarimas por la regla GM', () => {
    const weekly = weeklyWith([
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l1', 110)] },
      { id: 'tB', day: TUE, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l2', 50)] },
    ]);
    const board = boardFromWeekly(null, weekly, [], MON, catalog);
    expect(board.date).toBe('2026-11-30');
    expect(board.trailers).toHaveLength(1);
    const t = board.trailers[0]!;
    expect(t.weeklyTruckId).toBe('tA');
    expect(t.pallets.map((p) => p.pieces)).toEqual([25, 25, 25, 25, 10]);
    expect(t.pallets.every((p) => p.destinationId === 'gm-slp' && p.locked)).toBe(true);
  });

  it('conserva el acomodo manual de lo que no cambió y rehace solo el grupo que cambió', () => {
    const weekly = weeklyWith([
      {
        id: 'tA',
        day: MON,
        routeKey: SLP_ROUTE,
        trailerTypeId: '53FT_SECA',
        lines: [slpLine('l1', 50)],
      },
    ]);
    const board: LoadPlan = {
      id: 'b',
      date: '2026-11-30',
      unassigned: [],
      trailers: [
        {
          id: 'Camión 1',
          typeId: '53FT_SECA',
          destinationIds: ['gm-slp'],
          weeklyTruckId: 'tA',
          pallets: [
            { id: 'manual-2', partCode: SLP_PART, destinationId: 'gm-slp', pieces: 25, occupancy: 0.02, slotIndex: 0, locked: true },
            { id: 'manual-1', partCode: SLP_PART, destinationId: 'gm-slp', pieces: 25, occupancy: 0.02, slotIndex: 1, locked: true },
          ],
        },
      ],
    };
    const same = boardFromWeekly(board, weekly, [], MON, catalog);
    expect(same.trailers[0]!.pallets.map((p) => p.id)).toEqual(['manual-2', 'manual-1']);

    const grown = weeklyWith([
      { ...weekly.trucks[0]!, lines: [slpLine('l1', 75)] },
    ]);
    const changed = boardFromWeekly(board, grown, [], MON, catalog);
    expect(changed.trailers[0]!.id).toBe('Camión 1');
    expect(changed.trailers[0]!.pallets.reduce((s, p) => s + p.pieces, 0)).toBe(75);
    expect(changed.trailers[0]!.pallets.map((p) => p.id)).not.toContain('manual-1');
  });

  it('"Sin asignar" muestra el pendiente del día', () => {
    const weekly = weeklyWith([
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l1', 50)] },
    ]);
    const items = [item(SLP_PART, SLP, SLP_ROUTE, 80, MON)];
    const board = boardFromWeekly(null, weekly, items, MON, catalog);
    expect(board.unassigned.reduce((s, p) => s + p.pieces, 0)).toBe(30);
    expect(board.unassigned.every((p) => !p.locked && p.slotIndex === null)).toBe(true);
  });
});

describe('weeklyFromBoard (tablero → planeador)', () => {
  const linkedBoard = (pieces: number[]): LoadPlan => ({
    id: 'b',
    date: '2026-11-30',
    unassigned: [],
    trailers: [
      {
        id: 'Camión 1',
        typeId: '53FT_SECA',
        destinationIds: ['gm-slp'],
        weeklyTruckId: 'tA',
        pallets: pieces.map((n, i) => ({
          id: `p${i}`,
          partCode: SLP_PART,
          destinationId: 'gm-slp',
          pieces: n,
          occupancy: 0.02,
          slotIndex: i,
          locked: true,
        })),
      },
    ],
  });

  it('escribe las piezas del trailer en su camión (línea fijada) y adelanta de días siguientes', () => {
    const weekly = weeklyWith([
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [{ ...slpLine('l1', 50), pinned: false }] },
    ]);
    const items = [item(SLP_PART, SLP, SLP_ROUTE, 50, MON), item(SLP_PART, SLP, SLP_ROUTE, 100, WED)];
    const r = weeklyFromBoard(weekly, items, MON, linkedBoard([25, 25]), linkedBoard([25, 25, 25, 25]), destinations);
    const line = r.weekly.trucks[0]!.lines[0]!;
    expect(line).toMatchObject({ id: 'l1', pieces: 100, pinned: true, extra: false });
    expect(r.advanced).toEqual([{ fromDay: WED, partCode: SLP_PART, gmDestination: SLP, pieces: 50 }]);
    expect(line.moveIds).toHaveLength(1);
    expect(effectiveDemand(items, r.weekly.moves, MON).reduce((s, it) => s + it.pieces, 0)).toBe(100);
    expect(r.surplus).toEqual([]);
  });

  it('sin pendiente en días siguientes queda como sobra', () => {
    const weekly = weeklyWith([
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l1', 50)] },
    ]);
    const items = [item(SLP_PART, SLP, SLP_ROUTE, 50, MON)];
    const r = weeklyFromBoard(weekly, items, MON, linkedBoard([25, 25]), linkedBoard([25, 25, 25]), destinations);
    expect(r.weekly.moves).toEqual([]);
    expect(r.surplus).toEqual([{ partCode: SLP_PART, gmDestination: SLP, pieces: 25, noAdvance: false }]);
  });

  it('Springhill / Factory Zero no se adelanta: queda como sobra con aviso', () => {
    const weekly = weeklyWith([
      {
        id: 'tA',
        day: MON,
        routeKey: 'SPRINGHILL_FACTORY_ZERO',
        trailerTypeId: '53FT_SECA',
        lines: [{ id: 'l1', partCode: SPRING_PART, gmDestination: SPRING, pieces: 18, pallets: 1, pinned: true, extra: false }],
      },
    ]);
    const items = [item(SPRING_PART, SPRING, 'SPRINGHILL_FACTORY_ZERO', 18, MON), item(SPRING_PART, SPRING, 'SPRINGHILL_FACTORY_ZERO', 18, WED)];
    const springBoard = (pieces: number[]): LoadPlan => ({
      id: 'b',
      date: '2026-11-30',
      unassigned: [],
      trailers: [
        {
          id: 'Camión 1',
          typeId: '53FT_SECA',
          destinationIds: ['gm-spring'],
          weeklyTruckId: 'tA',
          pallets: pieces.map((n, i) => ({ id: `s${i}`, partCode: SPRING_PART, destinationId: 'gm-spring', pieces: n, occupancy: 0.05, slotIndex: i, locked: true })),
        },
      ],
    });
    const r = weeklyFromBoard(weekly, items, MON, springBoard([18]), springBoard([18, 18]), destinations);
    expect(r.weekly.moves).toEqual([]);
    expect(r.surplus).toEqual([{ partCode: SPRING_PART, gmDestination: SPRING, pieces: 18, noAdvance: true }]);
  });

  it('trailer nuevo con carga estrena camión; camión sin trailer se quita', () => {
    const weekly = weeklyWith([
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l1', 50)] },
    ]);
    const items = [item(SLP_PART, SLP, SLP_ROUTE, 50, MON)];
    const board: LoadPlan = {
      id: 'b',
      date: '2026-11-30',
      unassigned: [],
      trailers: [
        {
          id: 'Camión 2',
          typeId: '48FT_SECA',
          destinationIds: ['gm-slp'],
          pallets: [
            { id: 'p', partCode: SLP_PART, destinationId: 'gm-slp', pieces: 50, occupancy: 0.04, slotIndex: 0, locked: true },
          ],
        },
      ],
    };
    const r = weeklyFromBoard(weekly, items, MON, linkedBoard([25, 25]), board, destinations);
    expect(r.weekly.trucks.map((t) => t.id)).not.toContain('tA');
    expect(r.weekly.trucks).toHaveLength(1);
    const truck = r.weekly.trucks[0]!;
    expect(truck).toMatchObject({ day: MON, routeKey: SLP_ROUTE, trailerTypeId: '48FT_SECA' });
    expect(r.board.trailers[0]!.weeklyTruckId).toBe(truck.id);
  });

  it('solo cambia lo que cambió en el tablero: un camión que no coincidía y no se tocó queda igual', () => {
    const weekly = weeklyWith([
      // El camión trae 60 pzs pero su trailer solo 50 (p. ej. una parte que no entró al tablero).
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l1', 60)] },
      { id: 'tB', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l2', 25)] },
    ]);
    const items = [item(SLP_PART, SLP, SLP_ROUTE, 85, MON)];
    const two = (a: number[], b: number[]): LoadPlan => ({
      id: 'b',
      date: '2026-11-30',
      unassigned: [],
      trailers: [
        { ...linkedBoard(a).trailers[0]! },
        { ...linkedBoard(b).trailers[0]!, id: 'Camión 2', weeklyTruckId: 'tB', pallets: linkedBoard(b).trailers[0]!.pallets.map((p) => ({ ...p, id: `q${p.id}` })) },
      ],
    });
    // Una tarima de 25 del Camión 2 pasa al Camión 1.
    const r = weeklyFromBoard(weekly, items, MON, two([25, 25], [25]), two([25, 25, 25], []), destinations);
    expect(r.weekly.trucks.find((t) => t.id === 'tA')!.lines.map((l) => l.pieces)).toEqual([85]);
    expect(r.weekly.trucks.find((t) => t.id === 'tB')!.lines).toEqual([]);
    expect(r.weekly.moves).toEqual([]);
  });

  it('un trailer ligado no puede mezclar rutas', () => {
    const weekly = weeklyWith([
      { id: 'tA', day: MON, routeKey: SLP_ROUTE, trailerTypeId: '53FT_SECA', lines: [slpLine('l1', 50)] },
    ]);
    const board = linkedBoard([25]);
    board.trailers[0]!.pallets.push({ id: 'x', partCode: 'P-SIL', destinationId: 'gm-silao', pieces: 10, occupancy: 0.02, slotIndex: 1, locked: true });
    expect(boardRouteConflicts(board, weekly, MON, destinations)).toEqual(['Camión 1']);
    expect(boardRouteConflicts(linkedBoard([25]), weekly, MON, destinations)).toEqual([]);
  });
});

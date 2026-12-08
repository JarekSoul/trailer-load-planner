/**
 * Ronda 4b — camión suelto (Springhill / Factory Zero): sin capacidad, número de pallets enviados.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRAILER_TYPES, type Destination, type Trailer } from '@domain/entities';
import { LoadValidator } from '@domain/index';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import { GM_SHIPPING_RULES, getShippingRule, isLooseLoad } from '@infrastructure/edi/GmShippingRules';
import {
  emptyPlan,
  palletsByDestination,
  routeDayStatus,
  truckOccupancy,
  truckPallets,
  weekDemandItems,
  weekTotals,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';
import { addTruck, fillTruck, fillTruckWithPart, refillDay, setTruckCount } from '@infrastructure/weekly/WeeklyPlanFill';
import { capSourceToTruck, movePallets, moveWarnings, quantityOptions } from '@infrastructure/weekly/WeeklyPlanMoves';
import { boardFromWeekly, placeOnBoard, boardPalletsFor, type BoardSyncCatalog } from '@infrastructure/weekly/WeeklyBoardSync';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const DAYS = [MON, TUE, WED, '20261203', '20261204', '20261205'];
const SPRING = 'GM SPRINGHILL';
const FZ = 'GM FACTORY ZERO';
const ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SP_PART = '84000001';
const FZ_PART = '84000002';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const plan0 = (): WeeklyPlan => emptyPlan('2026-11-30', DAYS);
const line = (id: string, partCode: string, gm: string, pieces: number, pallets: number): WeeklyLine => ({
  id,
  partCode,
  gmDestination: gm,
  pieces,
  pallets,
  pinned: true,
  extra: false,
});
const truck = (id: string, day: string, lines: WeeklyLine[], routeKey = ROUTE): WeeklyTruck => ({ id, day, routeKey, trailerTypeId: '53FT_SECA', lines });
const trucksOf = (p: WeeklyPlan, day: string, route = ROUTE) => p.trucks.filter((t) => t.day === day && t.routeKey === route);

describe('regla e isLooseLoad', () => {
  it('Springhill / Factory Zero es carga suelta; el resto no', () => {
    expect(getShippingRule(SPRING)?.looseLoad).toBe(true);
    expect(GM_SHIPPING_RULES.filter((r) => r.looseLoad).map((r) => r.truckGroupKey)).toEqual([ROUTE]);
    expect(isLooseLoad(SPRING)).toBe(true);
    expect(isLooseLoad(FZ)).toBe(true);
    expect(isLooseLoad('FACTORY ZERO')).toBe(true);
    expect(isLooseLoad(ROUTE)).toBe(true);
    expect(isLooseLoad(truck('t', MON, []))).toBe(true);
    expect(isLooseLoad(SLP)).toBe(false);
    expect(isLooseLoad(SLP_ROUTE)).toBe(false);
    expect(isLooseLoad(truck('t', MON, [], SLP_ROUTE))).toBe(false);
    expect(isLooseLoad('')).toBe(false);
  });
});

describe('ocupación y pallets enviados', () => {
  it('40 tarimas en un camión suelto: ocupación 0 (nunca lleno ni sobrecupo) y 40 pallets', () => {
    const t = truck('t1', MON, [line('a', SP_PART, SPRING, 540, 30), line('b', FZ_PART, FZ, 240, 10)]);
    expect(truckOccupancy(t)).toBe(0);
    expect(truckPallets(t)).toBe(40);
    expect(palletsByDestination(t.lines)).toEqual([
      { gmDestination: FZ, pallets: 10 },
      { gmDestination: SPRING, pallets: 30 },
    ]);
  });

  it('las demás rutas siguen con su %', () => {
    const t = truck('t1', MON, [line('a', SLP_PART, SLP, 700, 28)], SLP_ROUTE);
    expect(truckOccupancy(t)).toBeCloseTo(0.5);
  });
});

describe('reparto sin capacidad', () => {
  // 720 pzs Springhill = 40 tar + 480 pzs Factory Zero = 20 tar → 60 tarimas el lunes
  const items = weekDemandItems({ [MON]: [o(SP_PART, SPRING, 720), o(FZ_PART, FZ, 480)] });

  it('un camión se lleva todo lo del día (no queda pendiente por capacidad)', () => {
    const p = setTruckCount(plan0(), items, MON, ROUTE, 1, '53FT_SECA');
    expect(trucksOf(p, MON).map(truckPallets)).toEqual([60]);
    expect(routeDayStatus(p, items, MON, ROUTE)).toMatchObject({ pendingPallets: 0, pendingPieces: 0 });
  });

  it('con dos camiones no parte la carga por capacidad: todo va en el primero', () => {
    const p = setTruckCount(plan0(), items, MON, ROUTE, 2, '53FT_SECA');
    expect(trucksOf(p, MON).map(truckPallets)).toEqual([60, 0]);
    const again = refillDay(p, items, MON, ROUTE);
    expect(trucksOf(again, MON).map(truckPallets)).toEqual([60, 0]);
  });

  it('mover a un camión suelto nunca es sobrecupo', () => {
    const base = setTruckCount(plan0(), items, MON, ROUTE, 1, '53FT_SECA');
    const t = trucksOf(base, MON)[0]!;
    const extraItems = weekDemandItems({ [MON]: [o(SP_PART, SPRING, 720), o(FZ_PART, FZ, 480)], [TUE]: [o(SP_PART, SPRING, 900)] });
    const src = { kind: 'pending', day: TUE, partCode: SP_PART, gmDestination: SPRING, pallets: 50 } as const;
    const dst = { kind: 'truck', truckId: t.id } as const;
    // Martes → camión del lunes es adelanto: sigue pidiendo confirmarlo, pero nunca sobrecupo.
    expect(moveWarnings(base, extraItems, src, dst)).toEqual({ ok: true, advance: true, overCapacityPct: null });
    const r = movePallets(base, extraItems, src, dst, { allowAdvance: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(truckPallets(r.plan.trucks.find((x) => x.id === t.id)!)).toBe(110);
  });

  it('agregar camión y mover: todo cabe', () => {
    const big = weekDemandItems({ [WED]: [o(SP_PART, SPRING, 1800)] }); // 100 tar
    const added = addTruck(plan0(), big, WED, ROUTE, '53FT_SECA');
    expect(trucksOf(added.plan, WED).map(truckPallets)).toEqual([100]);
  });

  it('quantityOptions de un destino suelto: solo "todas"', () => {
    const p = { ...plan0(), trucks: [truck('t1', MON, [line('a', SP_PART, SPRING, 180, 10)])] };
    expect(quantityOptions(p, 't1', SP_PART, SPRING, 900)).toEqual({ all: 900 });
    expect(quantityOptions(p, 't1', FZ_PART, FZ, 240)).toEqual({ all: 240 });
  });

  it('capSourceToTruck no recorta en un camión suelto', () => {
    const p = { ...plan0(), trucks: [truck('t1', MON, [line('a', SP_PART, SPRING, 900, 50)])] };
    const src = { kind: 'pending', day: MON, partCode: SP_PART, gmDestination: SPRING, pallets: 40 } as const;
    expect(capSourceToTruck(p, src, 't1')).toEqual({ src, requested: 40, moved: 40 });
  });

  it('fillTruck en camión suelto: carga todo el pendiente del día, sin adelanto ni extra', () => {
    const week = weekDemandItems({ [MON]: [o(SP_PART, SPRING, 720)], [TUE]: [o(SP_PART, SPRING, 180)] });
    const p = { ...plan0(), trucks: [truck('t1', MON, [])] };
    const r = fillTruck(p, week, 't1', 1, true);
    expect(r).toMatchObject({ advancedPieces: 0, extraPallets: 0, blockedAdvance: false });
    expect(truckPallets(r.plan.trucks[0]!)).toBe(40);
    expect(r.plan.moves).toEqual([]);
  });

  it('fillTruckWithPart en camión suelto (sin piezas): solo el pendiente de hoy de esa parte, sin extra', () => {
    const week = weekDemandItems({ [MON]: [o(SP_PART, SPRING, 720)], [TUE]: [o(SP_PART, SPRING, 180)] });
    const p = { ...plan0(), trucks: [truck('t1', MON, [])] };
    const r = fillTruckWithPart(p, week, 't1', 1, SP_PART, SPRING);
    expect(r).toMatchObject({ advancedPieces: 0, extraPallets: 0 });
    expect(r.plan.trucks[0]!.lines.map((l) => [l.pieces, l.extra])).toEqual([[720, false]]);
  });
});

describe('totales de la semana', () => {
  it('ruta suelta: pallets enviados y camiones que faltan = días con pendiente sin camión', () => {
    const items = weekDemandItems({ [MON]: [o(SP_PART, SPRING, 720)], [TUE]: [o(FZ_PART, FZ, 1200)], [WED]: [o(SP_PART, SPRING, 18)] });
    const p = setTruckCount(plan0(), items, MON, ROUTE, 1, '53FT_SECA');
    const row = weekTotals(p, items).find((t) => t.routeKey === ROUTE)!;
    expect(row.loadedPallets).toBe(40);
    // MAR (50 tar) y MIÉ (1 tar) sin camión → 2; nunca por capacidad (51 tar no son 2 camiones).
    expect(row.trucksMissing).toBe(2);
  });

  it('otras rutas siguen calculando por capacidad', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 2800)] }); // 112 tar = 2 camiones
    expect(weekTotals(plan0(), items).find((t) => t.routeKey === SLP_ROUTE)!.trucksMissing).toBe(2);
  });
});

describe('tablero (Plan del día)', () => {
  const destinations: Destination[] = [
    { id: 'gm-spring', name: SPRING },
    { id: 'gm-fz', name: FZ },
    { id: 'gm-slp', name: SLP },
  ];
  const catalog: BoardSyncCatalog = { parts: [], destinations, trailerTypes: DEFAULT_TRAILER_TYPES };
  const typesById = new Map(DEFAULT_TRAILER_TYPES.map((t) => [t.id, t]));

  it('el trailer de un camión suelto queda con looseLoad y sin sobrecupo aunque lleve 60 tarimas', () => {
    const weekly = { ...plan0(), trucks: [truck('t1', MON, [line('a', SP_PART, SPRING, 720, 40), line('b', FZ_PART, FZ, 480, 20)])] };
    const board = boardFromWeekly(null, weekly, [], MON, catalog);
    const trailer = board.trailers[0]!;
    expect(trailer.looseLoad).toBe(true);
    expect(trailer.pallets).toHaveLength(60);
    const v = LoadValidator.validateLoadPlan(board, typesById, new Map());
    expect(v.valid).toBe(true);
  });

  it('el trailer de otra ruta no es suelto y sí marca sobrecupo', () => {
    const weekly = { ...plan0(), trucks: [truck('t1', MON, [line('a', SLP_PART, SLP, 2500, 100)], SLP_ROUTE)] };
    const board = boardFromWeekly(null, weekly, [], MON, catalog);
    expect(board.trailers[0]!.looseLoad).toBeFalsy();
    expect(LoadValidator.validateLoadPlan(board, typesById, new Map()).valid).toBe(false);
  });

  it('LoadValidator: un trailer looseLoad no tiene sobrecupo', () => {
    const t: Trailer = {
      id: 'Camión 1',
      typeId: '53FT_SECA',
      destinationIds: ['gm-spring'],
      looseLoad: true,
      pallets: Array.from({ length: 80 }, (_, i) => ({
        id: `p${i}`,
        partCode: SP_PART,
        destinationId: 'gm-spring',
        pieces: 18,
        occupancy: 1 / 26,
        slotIndex: i,
        locked: true,
      })),
    };
    expect(LoadValidator.validateTrailer(t, typesById.get('53FT_SECA')!, new Map()).valid).toBe(true);
    expect(() => LoadValidator.assertTrailerValid(t, typesById.get('53FT_SECA')!, new Map())).not.toThrow();
  });

  it('placeOnBoard mete tarimas nuevas al trailer suelto aunque pase de 100 %', () => {
    const weekly = { ...plan0(), trucks: [truck('t1', MON, [line('a', SP_PART, SPRING, 720, 40)])] };
    const board = boardFromWeekly(null, weekly, [], MON, catalog);
    const extra = boardPalletsFor(SP_PART, 'gm-spring', 180, catalog, '53FT_SECA');
    const next = placeOnBoard(board, extra, weekly, MON, catalog);
    expect(next.trailers[0]!.pallets).toHaveLength(50);
    expect(next.unassigned).toHaveLength(0);
  });
});

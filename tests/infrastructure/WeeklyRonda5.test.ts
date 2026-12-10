/**
 * Ronda 5 — todos los destinos conocidos como rutas del planeador, "+ Agregar pieza" y
 * rutas sin regla de capacidad como carga suelta.
 */
import { describe, expect, it } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import { canAdvanceTo, GM_SHIPPING_RULES, isLooseLoad } from '@infrastructure/edi/GmShippingRules';
import {
  emptyPlan,
  pendingPartsFor,
  routeDayStatus,
  truckOccupancy,
  weekDemandItems,
  type WeeklyPlan,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';
import { addPieceToTruck, setTruckCount } from '@infrastructure/weekly/WeeklyPlanFill';
import { movePallets, quantityOptions } from '@infrastructure/weekly/WeeklyPlanMoves';
import { knownRouteKeys } from '@infrastructure/weekly/WeeklyRoutes';
import { weeklyDayToOrders } from '@infrastructure/weekly/WeeklyToDaily';
import { boardFromWeekly, weeklyFromBoard } from '@infrastructure/weekly/WeeklyBoardSync';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { LoadValidator } from '@domain/index';
import { buildGmDailyPlanRows } from '@infrastructure/edi/GmDailyPlanExporter';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const DAYS = [MON, TUE, WED, '20261203', '20261204', '20261205'];
const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const plan0 = (): WeeklyPlan => emptyPlan('2026-11-30', DAYS);
const truck = (id: string, day: string, routeKey: string): WeeklyTruck => ({ id, day, routeKey, trailerTypeId: '53FT_SECA', lines: [] });
const withTrucks = (trucks: WeeklyTruck[]): WeeklyPlan => ({ ...plan0(), trucks });
const truckOf = (p: WeeklyPlan, id: string) => p.trucks.find((t) => t.id === id)!;

describe('Rutas sin regla de capacidad = carga suelta', () => {
  it('Fort Wayne, Orion, Burton (asOrdered), Auburn y destinos desconocidos son carga suelta', () => {
    for (const r of ['FORT_WAYNE', 'ORION', 'BURTON', 'AUBURN', 'SPRINGHILL_FACTORY_ZERO']) expect(isLooseLoad(r)).toBe(true);
    for (const d of ['GM FORT WAYNE', 'ORION', 'GM BURTON MI', 'GM AUBURN HILLS', 'GM TOLUCA']) expect(isLooseLoad(d)).toBe(true);
    expect(isLooseLoad({ routeKey: 'AUBURN' })).toBe(true);
  });

  it('las rutas con capacidad siguen igual', () => {
    for (const r of ['SAN_LUIS_POTOSI', 'RAMOS', 'SILAO', 'ARLINGTON']) expect(isLooseLoad(r)).toBe(false);
    for (const d of ['GM SAN LUIS P', 'GM', 'GM SILAO', 'GM ARLINGTON']) expect(isLooseLoad(d)).toBe(false);
    expect(isLooseLoad('')).toBe(false);
  });

  it('no se inventan capacidades: un camión de Auburn no tiene ocupación ni sobrecupo', () => {
    const p = withTrucks([
      { ...truck('a', MON, 'AUBURN'), lines: [{ id: 'l', partCode: 'X1', gmDestination: 'GM AUBURN HILLS', pieces: 99999, pallets: 1, pinned: true, extra: true }] },
    ]);
    expect(truckOccupancy(truckOf(p, 'a'))).toBe(0);
    expect(quantityOptions(p, 'a', 'X1', 'GM AUBURN HILLS', 500)).toEqual({ all: 500 });
  });

  it('canAdvance se respeta: Springhill no, Fort Wayne / Orion / Auburn sí', () => {
    expect(canAdvanceTo('GM SPRINGHILL')).toBe(false);
    expect(canAdvanceTo('GM FORT WAYNE')).toBe(true);
    expect(canAdvanceTo('ORION')).toBe(true);
    expect(canAdvanceTo('GM AUBURN HILLS')).toBe(true);
  });

  it('Fort Wayne: subir camiones mete todo el pendiente del día en el primero; mover entre días funciona', () => {
    const items = weekDemandItems({ [MON]: [o('A1', 'GM FORT WAYNE', 5000)], [TUE]: [o('A1', 'GM FORT WAYNE', 300)] });
    const p1 = setTruckCount(plan0(), items, MON, 'FORT_WAYNE', 1, '53FT_SECA');
    expect(p1.trucks).toHaveLength(1);
    expect(p1.trucks[0]!.lines.map((l) => l.pieces)).toEqual([5000]);
    // adelantar martes → lunes (Fort Wayne sí se adelanta)
    const r = movePallets(p1, items, { kind: 'pending', day: TUE, partCode: 'A1', gmDestination: 'GM FORT WAYNE', pallets: 0, pieces: 300 }, { kind: 'truck', truckId: p1.trucks[0]!.id });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pendingPartsFor(r.plan, items, TUE, 'FORT_WAYNE')).toEqual([]);
    expect(weeklyDayToOrders(r.plan, MON)).toEqual([{ partCode: 'A1', destinationId: 'GM FORT WAYNE', destinationName: 'GM FORT WAYNE', pieces: 5300 }]);
  });
});

describe('knownRouteKeys', () => {
  it('incluye todas las rutas de las reglas y de los destinos GM conocidos (Auburn incluido)', () => {
    const keys = knownRouteKeys({});
    for (const r of GM_SHIPPING_RULES) expect(keys).toContain(r.truckGroupKey);
    expect(keys).toContain('AUBURN');
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('agrega destinos de documentos, lista de códigos, etiquetas, catálogo, EDI y camiones', () => {
    const keys = knownRouteKeys({
      docDestinations: ['GM TOLUCA', 'GM FORT WAYNE'],
      codeList: [{ destinationKey: 'GM LANSING', realDestination: 'LANSING' }, { destinationKey: '', realDestination: '' }],
      labelSpecs: [{ truckGroupKey: 'WENTZVILLE' }],
      boardDestinations: ['Saltillo', 'GM ROMULUS'],
      items: [{ routeKey: 'GM FLINT' }],
      trucks: [{ routeKey: 'GM DEFIANCE' }],
    });
    expect(keys).toEqual(expect.arrayContaining(['GM TOLUCA', 'GM LANSING', 'WENTZVILLE', 'GM ROMULUS', 'GM FLINT', 'GM DEFIANCE']));
    // destinos de ejemplo del tablero que no son GM no se vuelven rutas
    expect(keys).not.toContain('SALTILLO');
    expect(keys).not.toContain('GM SALTILLO');
    expect(keys).not.toContain('');
  });
});

describe('addPieceToTruck (+ Agregar pieza)', () => {
  it('sin demanda: la pieza entra como extra (azul) y fijada', () => {
    const p = withTrucks([truck('o', MON, 'ORION')]);
    const r = addPieceToTruck(p, [], 'o', 'X9', 'ORION', 120);
    expect(r).not.toBe(p);
    expect(truckOf(r, 'o').lines.map((l) => [l.partCode, l.pieces, l.extra, l.pinned])).toEqual([['X9', 120, true, true]]);
    expect(r.moves).toEqual([]);
    expect(weeklyDayToOrders(r, MON)).toEqual([{ partCode: 'X9', destinationId: 'ORION', destinationName: 'ORION', pieces: 120 }]);
  });

  it('con pendiente de ese día: primero cubre el pendiente, lo demás es extra; no adelanta otros días', () => {
    const items = weekDemandItems({ [MON]: [o('26456296', 'GM SAN LUIS P', 100)], [TUE]: [o('26456296', 'GM SAN LUIS P', 500)] });
    const p = withTrucks([truck('s', MON, 'SAN_LUIS_POTOSI')]);
    const r = addPieceToTruck(p, items, 's', '26456296', 'GM SAN LUIS P', 250);
    expect(truckOf(r, 's').lines.map((l) => [l.pieces, l.extra, l.pinned])).toEqual([
      [100, false, true],
      [150, true, true],
    ]);
    expect(r.moves).toEqual([]);
    expect(routeDayStatus(r, items, MON, 'SAN_LUIS_POTOSI').pendingPieces).toBe(0);
    expect(routeDayStatus(r, items, TUE, 'SAN_LUIS_POTOSI').pendingPieces).toBe(500);
  });

  it('piezas ≤ 0, camión inexistente o destino de otra ruta → mismo plan', () => {
    const p = withTrucks([truck('o', MON, 'ORION')]);
    expect(addPieceToTruck(p, [], 'o', 'X9', 'ORION', 0)).toBe(p);
    expect(addPieceToTruck(p, [], 'nope', 'X9', 'ORION', 10)).toBe(p);
    expect(addPieceToTruck(p, [], 'o', 'X9', 'GM SILAO', 10)).toBe(p);
  });
});

describe('sincronía con el tablero de Plan del día', () => {
  it('un camión de Orion / Fort Wayne pasa al tablero como trailer suelto (sin sobrecupo) y regresa igual', () => {
    const catalog = { parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES };
    const weekly: WeeklyPlan = {
      ...plan0(),
      trucks: [
        { ...truck('o', MON, 'ORION'), lines: [{ id: 'l1', partCode: 'X9', gmDestination: 'ORION', pieces: 9000, pallets: 90, pinned: true, extra: true }] },
        { ...truck('f', MON, 'FORT_WAYNE'), lines: [{ id: 'l2', partCode: 'A1', gmDestination: 'GM FORT WAYNE', pieces: 40, pallets: 1, pinned: true, extra: true }] },
      ],
    };
    const board = boardFromWeekly(null, weekly, [], MON, catalog);
    expect(board.trailers.map((t) => t.looseLoad)).toEqual([true, true]);
    expect(board.trailers[0]!.pallets.reduce((s, p) => s + p.pieces, 0)).toBe(9000);
    const v = LoadValidator.validateLoadPlan(board, new Map(DEFAULT_TRAILER_TYPES.map((t) => [t.id, t])), new Map());
    expect(v.valid).toBe(true);
    const back = weeklyFromBoard(weekly, [], MON, board, board, []);
    expect(weeklyDayToOrders(back.weekly, MON)).toEqual(weeklyDayToOrders(weekly, MON));
  });
});

describe('descarga', () => {
  it('el Plan del Día GM incluye las piezas agregadas a mano (Orion / Auburn, sin demanda)', () => {
    let p = withTrucks([truck('o', MON, 'ORION'), truck('a', MON, 'AUBURN')]);
    p = addPieceToTruck(p, [], 'o', 'X9', 'ORION', 40);
    p = addPieceToTruck(p, [], 'a', 'Y7', 'GM AUBURN HILLS', 12);
    const { rows } = buildGmDailyPlanRows({
      orders: weeklyDayToOrders(p, MON),
      gmCodes: [],
      deliveryDate: '2026-11-30',
      counters: { GMS: 1, GMP: 1, GMM: 1, GMU: 1 },
    });
    expect(rows.map((r) => [r.partCode, r.pieces])).toEqual(
      expect.arrayContaining([
        ['X9', 40],
        ['Y7', 12],
      ]),
    );
  });
});

describe('Domingo opcional: agregar y quitar', () => {
  const SUN = '20261206';
  it('agregar el domingo suma un día al final y es idempotente', async () => {
    const { addSundayToPlan } = await import('@domain/weekly/WeeklyPlanModel');
    const p = addSundayToPlan(plan0());
    expect(p.days).toEqual([...DAYS, SUN]);
    expect(addSundayToPlan(p)).toBe(p);
    expect(plan0().days).toHaveLength(6); // el original no se toca
  });

  it('quitar el domingo solo se puede si no tiene camiones ni movimientos', async () => {
    const { addSundayToPlan, removeSundayFromPlan, canRemoveSunday } = await import('@domain/weekly/WeeklyPlanModel');
    const p = addSundayToPlan(plan0());
    expect(canRemoveSunday(p)).toBeNull();
    expect(removeSundayFromPlan(p).days).toEqual(DAYS);
    const withTruck = { ...p, trucks: [truck('t1', SUN, 'SAN_LUIS_POTOSI')] };
    expect(canRemoveSunday(withTruck)).toMatch(/camiones/);
    expect(removeSundayFromPlan(withTruck)).toBe(withTruck);
    const withMove = { ...p, moves: [{ id: 'm1', partCode: 'P', gmDestination: 'GM', pieces: 5, fromDay: MON, toDay: SUN, dueDay: MON }] };
    expect(canRemoveSunday(withMove)).toMatch(/movimientos/);
  });
});

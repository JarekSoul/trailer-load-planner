import { describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import { gmDestinationsForRoute } from '@infrastructure/edi/GmCodeListAdapter';
import {
  effectiveDemand,
  emptyPlan,
  pendingPartsFor,
  removedDemand,
  weekDemandItems,
  weekTotals,
  type DemandItem,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';
import { fillTruckWithPart, removeTrucks } from '@infrastructure/weekly/WeeklyPlanFill';
import { movePallets, sourceBlock, type MoveOutcome } from '@infrastructure/weekly/WeeklyPlanMoves';
import { routeCatalogParts, routePartChoices } from '@infrastructure/weekly/WeeklyPartChoices';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const FRI = '20261204';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SLP_PART2 = '26456297';
const SPRING = 'GM SPRINGHILL';
const FZ = 'GM FACTORY ZERO';
const SPRING_ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SPRING_PART = '84000001';
const BURTON = 'GM BURTON MI';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}
function line(id: string, partCode: string, gmDestination: string, pieces: number, pallets: number): WeeklyLine {
  return { id, partCode, gmDestination, pieces, pallets, pinned: false, extra: false };
}
function truck(id: string, day: string, routeKey: string, lines: WeeklyLine[] = []): WeeklyTruck {
  return { id, day, routeKey, trailerTypeId: '53', lines };
}
const withTrucks = (trucks: WeeklyTruck[]): WeeklyPlan => ({ ...emptyPlan('2026-11-30', DAYS), trucks });
const ok = (r: MoveOutcome) => {
  if (!r.ok) throw new Error(`esperaba ok, fue ${r.reason}`);
  return r;
};
const pendingPieces = (p: WeeklyPlan, items: DemandItem[], day: string, route: string) =>
  pendingPartsFor(p, items, day, route).reduce((s, x) => s + x.pieces, 0);
const truckOf = (p: WeeklyPlan, id: string) => p.trucks.find((t) => t.id === id)!;

describe('Quitar (no se embarca) → cubeta REMOVED', () => {
  test('lo quitado aparece en removedDemand y regresarlo a un camión restaura demanda y totales', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 250)] });
    const plan = withTrucks([truck('a', MON, SLP_ROUTE)]);
    const removed = ok(
      movePallets(plan, items, { kind: 'pending', day: MON, partCode: SLP_PART, gmDestination: SLP, pallets: 10 }, { kind: 'removed' }),
    ).plan;
    expect(pendingPieces(removed, items, MON, SLP_ROUTE)).toBe(0);
    expect(weekTotals(removed, items).find((t) => t.routeKey === SLP_ROUTE)!.demandPieces).toBe(0);
    expect(removedDemand(removed, items)).toEqual([
      { partCode: SLP_PART, gmDestination: SLP, routeKey: SLP_ROUTE, pieces: 250, dueDay: MON },
    ]);

    const src = { kind: 'removed' as const, dueDay: MON, partCode: SLP_PART, gmDestination: SLP, pallets: 10 };
    expect(sourceBlock(removed, items, src)).toEqual({ partCode: SLP_PART, gmDestination: SLP, pieces: 250 });
    const back = ok(movePallets(removed, items, { ...src, pieces: 100 }, { kind: 'truck', truckId: 'a' }));
    expect(back.late).toBe(false);
    expect(back.plan.moves.at(-1)).toMatchObject({ fromDay: 'REMOVED', toDay: MON, dueDay: MON, pieces: 100 });
    expect(removedDemand(back.plan, items)).toEqual([expect.objectContaining({ pieces: 150 })]);
    expect(effectiveDemand(items, back.plan.moves, MON)).toEqual([expect.objectContaining({ pieces: 100 })]);
    expect(truckOf(back.plan, 'a').lines).toEqual([
      expect.objectContaining({ pieces: 100, pinned: true, extra: false, moveIds: [back.plan.moves.at(-1)!.id] }),
    ]);
    const totals = weekTotals(back.plan, items).find((t) => t.routeKey === SLP_ROUTE)!;
    expect(totals.demandPieces).toBe(100);
    expect(totals.plannedPieces).toBe(100);

    // Tope: lo quitado de esa cubeta.
    const rest = ok(movePallets(back.plan, items, { ...src, pieces: 999 }, { kind: 'pending', day: MON })).plan;
    expect(removedDemand(rest, items)).toEqual([]);
    expect(effectiveDemand(items, rest.moves, MON)).toEqual([expect.objectContaining({ pieces: 250 })]);

    // Quitar el camión regresa lo que trajo de vuelta a "No se embarca".
    const noTruck = removeTrucks(back.plan, items, new Set(['a']));
    expect(removedDemand(noTruck, items)).toEqual([expect.objectContaining({ pieces: 250 })]);
  });

  test('lo quitado desde un camión también queda en la cubeta, con su dueDay', () => {
    const items = weekDemandItems({ [TUE]: [o(SLP_PART, SLP, 300)] });
    const plan0 = withTrucks([truck('a', MON, SLP_ROUTE)]);
    const adv = ok(
      movePallets(plan0, items, { kind: 'pending', day: TUE, partCode: SLP_PART, gmDestination: SLP, pallets: 12 }, { kind: 'truck', truckId: 'a' }),
    ).plan;
    const lineId = truckOf(adv, 'a').lines[0]!.id;
    const out = ok(movePallets(adv, items, { kind: 'line', truckId: 'a', lineId, pallets: 12 }, { kind: 'removed' })).plan;
    expect(removedDemand(out, items)).toEqual([expect.objectContaining({ pieces: 300, dueDay: TUE })]);
  });

  test('regresar a un día anterior a su dueDay es adelanto (Springhill pide permiso); a uno posterior es retraso', () => {
    const items = weekDemandItems({ [FRI]: [o(SPRING_PART, SPRING, 180)], [MON]: [o(SLP_PART, SLP, 100)] });
    let plan = withTrucks([truck('s', WED, SPRING_ROUTE)]);
    plan = ok(movePallets(plan, items, { kind: 'pending', day: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 10 }, { kind: 'removed' })).plan;
    plan = ok(movePallets(plan, items, { kind: 'pending', day: MON, partCode: SLP_PART, gmDestination: SLP, pallets: 4 }, { kind: 'removed' })).plan;
    const spring = { kind: 'removed' as const, dueDay: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 10 };
    expect(movePallets(plan, items, spring, { kind: 'truck', truckId: 's' })).toEqual({ ok: false, reason: 'NO_ADVANCE' });
    expect(ok(movePallets(plan, items, spring, { kind: 'truck', truckId: 's' }, { allowAdvance: true })).plan.moves.at(-1)).toMatchObject({
      fromDay: 'REMOVED',
      toDay: WED,
      pieces: 180,
    });
    // A pendiente de su propio día (FRI): ni adelanto ni retraso.
    expect(ok(movePallets(plan, items, spring, { kind: 'pending', day: FRI })).late).toBe(false);
    const slp = { kind: 'removed' as const, dueDay: MON, partCode: SLP_PART, gmDestination: SLP, pallets: 4 };
    expect(ok(movePallets(plan, items, slp, { kind: 'pending', day: TUE })).late).toBe(true);
  });
});

describe('fillTruckWithPart — Llenar con una pieza elegida', () => {
  const items = weekDemandItems({
    [MON]: [o(SLP_PART, SLP, 250), o(SLP_PART2, SLP, 100)],
    [TUE]: [o(SLP_PART, SLP, 500)],
  });

  test('Llenar: pendiente de hoy → adelanto → extra (aunque pase la demanda de la semana)', () => {
    const plan = withTrucks([truck('a', MON, SLP_ROUTE)]);
    const r = fillTruckWithPart(plan, items, 'a', 1, SLP_PART, SLP);
    const lines = truckOf(r.plan, 'a').lines;
    expect(lines).toEqual([
      expect.objectContaining({ partCode: SLP_PART, pieces: 250, pallets: 10, extra: false, pinned: false }),
      expect.objectContaining({ partCode: SLP_PART, pieces: 500, pallets: 20, extra: false, pinned: true }),
      expect.objectContaining({ partCode: SLP_PART, pieces: 650, pallets: 26, extra: true, pinned: true }),
    ]);
    expect(lines[1]!.moveIds).toEqual(r.plan.moves.map((m) => m.id));
    expect(r.plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 500, dueDay: TUE })]);
    expect(r).toMatchObject({ advancedPieces: 500, extraPallets: 26, blockedAdvance: false });
    // La otra parte sigue pendiente.
    expect(pendingPartsFor(r.plan, items, MON, SLP_ROUTE)).toEqual([expect.objectContaining({ partCode: SLP_PART2, pieces: 100 })]);
    // Quitar el camión regresa el adelanto.
    const back = removeTrucks(r.plan, items, new Set(['a']));
    expect(pendingPieces(back, items, TUE, SLP_ROUTE)).toBe(500);
  });

  test('Llenar a la mitad se detiene en 50 % sin extra', () => {
    const plan = withTrucks([truck('a', MON, SLP_ROUTE)]);
    const r = fillTruckWithPart(plan, items, 'a', 0.5, SLP_PART, SLP);
    expect(truckOf(r.plan, 'a').lines.map((l) => [l.pieces, l.pallets, l.extra])).toEqual([
      [250, 10, false],
      [450, 18, false],
    ]);
    expect(r.extraPallets).toBe(0);
  });

  test('camión ya lleno: no cambia el plan', () => {
    const plan = withTrucks([truck('a', MON, SLP_ROUTE, [line('x', SLP_PART2, SLP, 1400, 56)])]);
    expect(fillTruckWithPart(plan, items, 'a', 1, SLP_PART, SLP).plan).toBe(plan);
  });

  // Ronda 4b: Springhill / Factory Zero es carga suelta (sin capacidad): Llenar con una pieza (sin
  // piezas pedidas) solo carga su pendiente de hoy; sin meta no adelanta ni agrega extra (antes:
  // blockedAdvance y 26 tarimas extra contra la capacidad por omisión de 26).
  test('Springhill (carga suelta): solo el pendiente de hoy de la pieza, sin adelanto ni extra', () => {
    const sItems = weekDemandItems({ [WED]: [o(SPRING_PART, SPRING, 90)], [FRI]: [o(SPRING_PART, SPRING, 180)] });
    const plan = withTrucks([truck('s', WED, SPRING_ROUTE)]);
    const r = fillTruckWithPart(plan, sItems, 's', 1, SPRING_PART, SPRING, { allowAdvance: true });
    expect(r).toMatchObject({ blockedAdvance: false, advancedPieces: 0, extraPallets: 0 });
    expect(r.plan.moves).toHaveLength(0);
    expect(truckOf(r.plan, 's').lines.map((l) => [l.pieces, l.pallets, l.extra])).toEqual([[90, 5, false]]);
    // Sin pendiente hoy: no agrega nada (mismo plan).
    const none = fillTruckWithPart(withTrucks([truck('s', '20261203', SPRING_ROUTE)]), sItems, 's', 1, SPRING_PART, SPRING);
    expect(none.plan.trucks[0]!.lines).toEqual([]);
    // Con piezas pedidas sí junta esas piezas (pendiente → adelanto con permiso → extra), sin revisar capacidad.
    const byPieces = fillTruckWithPart(plan, sItems, 's', 1, SPRING_PART, SPRING, { pieces: 900, allowAdvance: true });
    expect(truckOf(byPieces.plan, 's').lines.map((l) => [l.pieces, l.extra])).toEqual([
      [90, false],
      [180, false],
      [630, true],
    ]);
  });

  test('parte sin piezas por tarima: pide piezas (needsPieces) y con piezas carga pendiente + extra', () => {
    const bItems = weekDemandItems({ [MON]: [o('99999999', BURTON, 100)] });
    const plan = withTrucks([truck('b', MON, 'BURTON')]);
    const none = fillTruckWithPart(plan, bItems, 'b', 1, '99999999', BURTON);
    expect(none.needsPieces).toBe(true);
    expect(none.plan).toBe(plan);
    const r = fillTruckWithPart(plan, bItems, 'b', 1, '99999999', BURTON, { pieces: 300 });
    expect(truckOf(r.plan, 'b').lines.map((l) => [l.pieces, l.extra])).toEqual([
      [100, false],
      [200, true],
    ]);
  });
});

describe('Piezas destacadas para Llenar', () => {
  test('gmDestinationsForRoute: Springhill / Factory Zero tiene 2 destinos', () => {
    expect(gmDestinationsForRoute(SPRING_ROUTE)).toEqual([SPRING, FZ]);
    expect(gmDestinationsForRoute(SLP_ROUTE)).toEqual([SLP]);
  });

  test('routeCatalogParts: hoja Etiquetas + lista de códigos de destinos de la ruta, sin repetir', () => {
    const parts = routeCatalogParts(
      SPRING_ROUTE,
      [
        { partCode: '84000002', gmCode: FZ, truckGroupKey: SPRING_ROUTE },
        { partCode: '26456296', gmCode: SLP, truckGroupKey: SLP_ROUTE },
      ],
      [
        { partCode: '84000003', destinationKey: 'GM SPRINGHILL', realDestination: 'SPRINGHILL' },
        { partCode: '84000002', destinationKey: 'GM FACTORY ZERO', realDestination: 'FACTORY ZERO' },
      ],
    );
    expect(parts).toEqual([
      { partCode: '84000002', gmDestination: FZ },
      { partCode: '84000003', gmDestination: SPRING },
    ]);
  });

  test('orden: más pendiente hoy, luego más pendiente en la semana, luego parte', () => {
    const items = weekDemandItems({
      [MON]: [o('A1', SLP, 100), o('B2', SLP, 300)],
      [TUE]: [o('C3', SLP, 900), o('A1', SLP, 50)],
      [WED]: [o('D4', SLP, 100)],
    });
    const plan = withTrucks([truck('a', MON, SLP_ROUTE, [line('x', 'B2', SLP, 300, 12)])]);
    const choices = routePartChoices(plan, items, MON, SLP_ROUTE, [
      { partCode: 'Z9', gmDestination: SLP },
      { partCode: 'A1', gmDestination: SLP },
      { partCode: 'E5', gmDestination: SLP },
    ]);
    expect(choices.map((c) => [c.partCode, c.pendingToday, c.pendingWeek])).toEqual([
      ['A1', 100, 150],
      ['C3', 0, 900],
      ['D4', 0, 100],
      ['B2', 0, 0],
      ['E5', 0, 0],
      ['Z9', 0, 0],
    ]);
  });
});

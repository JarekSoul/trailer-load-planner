import { describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import {
  effectiveDemand,
  emptyPlan,
  palletsFor,
  palletsPerTruckFor,
  pendingPartsFor,
  routeDayStatus,
  truckOccupancy,
  weekDemandItems,
  weekTotals,
  type DemandItem,
  type DemandMove,
  type WeeklyLine,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const THU = '20261203';
const FRI = '20261204';
const SLP = 'GM SAN LUIS P';
const SLP_PART = '26456296';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}
function line(partCode: string, gmDestination: string, pieces: number, pallets: number, extra = false): WeeklyLine {
  return { id: `${partCode}-${pieces}`, partCode, gmDestination, pieces, pallets, pinned: false, extra };
}
function truck(day: string, routeKey: string, lines: WeeklyLine[]): WeeklyTruck {
  return { id: `t-${day}-${routeKey}`, day, routeKey, trailerTypeId: '53', lines };
}
function move(partCode: string, gmDestination: string, pieces: number, fromDay: string, toDay: string, dueDay = fromDay): DemandMove {
  return { id: `m-${fromDay}-${toDay}-${dueDay}`, partCode, gmDestination, pieces, fromDay, toDay, dueDay };
}

describe('WeeklyPlanModel', () => {
  test('emptyPlan', () => {
    expect(emptyPlan('2026-11-30', DAYS)).toEqual({ version: 1, weekKey: '2026-11-30', days: DAYS, trucks: [], moves: [] });
  });

  test('weekDemandItems normaliza parte y destino GM y agrega por día', () => {
    const items = weekDemandItems({
      [FRI]: [o(' a ', 'San Luis Potosi', 60), o('A', 'GM SAN LUIS P', 40), o('B', 'Silao', 0)],
      [WED]: [],
    });
    expect(items).toEqual([{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 100, dueDay: FRI }]);
  });

  test('effectiveDemand: mover 100 piezas del viernes al miércoles conserva dueDay', () => {
    const items: DemandItem[] = [{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 300, dueDay: FRI }];
    const moves = [move('A', SLP, 100, FRI, WED)];
    expect(effectiveDemand(items, moves, FRI)).toEqual([{ ...items[0], pieces: 200 }]);
    expect(effectiveDemand(items, moves, WED)).toEqual([{ ...items[0], pieces: 100, dueDay: FRI }]);
  });

  test("effectiveDemand: mover a 'REMOVED' solo resta del origen", () => {
    const items: DemandItem[] = [{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 300, dueDay: FRI }];
    const moves = [move('A', SLP, 300, FRI, 'REMOVED')];
    expect(effectiveDemand(items, moves, FRI)).toEqual([]);
    for (const d of DAYS) expect(effectiveDemand(items, moves, d)).toEqual([]);
  });

  test('effectiveDemand: cadena FRI→WED→THU conserva dueDay y total', () => {
    const items: DemandItem[] = [{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 100, dueDay: FRI }];
    const moves = [move('A', SLP, 100, FRI, WED, FRI), move('A', SLP, 100, WED, THU, FRI)];
    expect(effectiveDemand(items, moves, WED)).toEqual([]);
    expect(effectiveDemand(items, moves, FRI)).toEqual([]);
    expect(effectiveDemand(items, moves, THU)).toEqual([{ ...items[0], pieces: 100, dueDay: FRI }]);
    const total = DAYS.flatMap((d) => effectiveDemand(items, moves, d)).reduce((s, it) => s + it.pieces, 0);
    expect(total).toBe(100);
    const plan = { ...emptyPlan('2026-11-30', DAYS), moves };
    expect(routeDayStatus(plan, items, THU, 'SAN_LUIS_POTOSI').late).toBe(false);
  });

  test('effectiveDemand: WED propio 50 + 100 de FRI, mover 150 a THU en dos movimientos', () => {
    const items: DemandItem[] = [
      { partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 50, dueDay: WED },
      { partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 100, dueDay: FRI },
    ];
    const moves = [move('A', SLP, 100, FRI, WED, FRI), move('A', SLP, 50, WED, THU, WED), move('A', SLP, 100, WED, THU, FRI)];
    expect(effectiveDemand(items, moves, WED)).toEqual([]);
    const thu = effectiveDemand(items, moves, THU);
    expect(thu.reduce((s, it) => s + it.pieces, 0)).toBe(150);
    expect(thu).toEqual(expect.arrayContaining([{ ...items[0], pieces: 50 }, { ...items[1], pieces: 100 }]));
    const total = DAYS.flatMap((d) => effectiveDemand(items, moves, d)).reduce((s, it) => s + it.pieces, 0);
    expect(total).toBe(150);
    const plan = { ...emptyPlan('2026-11-30', DAYS), moves };
    expect(routeDayStatus(plan, items, THU, 'SAN_LUIS_POTOSI').late).toBe(true); // 50 con dueDay WED llegan el jueves
  });

  test('effectiveDemand: una salida mayor que la cubeta no la deja negativa; una llegada sin origen no aparece', () => {
    const items: DemandItem[] = [{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 30, dueDay: WED }];
    const moves = [move('A', SLP, 100, WED, 'REMOVED', WED), move('A', SLP, 20, FRI, WED, WED)];
    // El viernes nunca tuvo demanda con dueDay WED: no llega nada.
    expect(effectiveDemand(items, moves, WED)).toEqual([]);
    expect(effectiveDemand(items, moves, FRI)).toEqual([]);
  });

  test('effectiveDemand: cada llegada se topa en lo que el origen tenía en ese momento', () => {
    const items: DemandItem[] = [{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 100, dueDay: THU }];
    const moves = [move('A', SLP, 80, THU, MON, THU), move('A', SLP, 80, THU, TUE, THU)];
    expect(effectiveDemand(items, moves, MON)).toEqual([{ ...items[0], pieces: 80 }]);
    expect(effectiveDemand(items, moves, TUE)).toEqual([{ ...items[0], pieces: 20 }]);
    expect(effectiveDemand(items, moves, THU)).toEqual([]);
  });

  test('recarga de EDI que cancela el origen: el adelanto queda como sobra, no como demanda', () => {
    const before = weekDemandItems({ [THU]: [o(SLP_PART, SLP, 3000)] });
    const plan = {
      ...emptyPlan('2026-11-30', DAYS),
      trucks: [truck(MON, 'SAN_LUIS_POTOSI', [line(SLP_PART, SLP, 1400, 56)])],
      moves: [move(SLP_PART, SLP, 1400, THU, MON, THU)],
    };
    expect(routeDayStatus(plan, before, MON, 'SAN_LUIS_POTOSI')).toMatchObject({ demandPieces: 1400, surplusPieces: 0 });

    const reloaded = weekDemandItems({ [THU]: [o(SLP_PART, SLP, 0)] });
    expect(effectiveDemand(reloaded, plan.moves, MON)).toEqual([]);
    expect(routeDayStatus(plan, reloaded, MON, 'SAN_LUIS_POTOSI')).toMatchObject({
      demandPieces: 0, plannedPieces: 1400, pendingPieces: 0, pendingPallets: 0, surplusPieces: 1400,
    });
    expect(weekTotals(plan, reloaded)).toEqual([
      { routeKey: 'SAN_LUIS_POTOSI', demandPieces: 0, plannedPieces: 0, pendingPallets: 0, extraPallets: 0, surplusPieces: 1400, trucksMissing: 0, loadedPallets: 56 },
    ]);
  });

  test('late: MON→TUE con dueDay MON es tarde', () => {
    const items: DemandItem[] = [{ partCode: 'A', gmDestination: SLP, routeKey: 'SAN_LUIS_POTOSI', pieces: 25, dueDay: MON }];
    const plan = { ...emptyPlan('2026-11-30', DAYS), moves: [move('A', SLP, 25, MON, TUE, MON)] };
    expect(routeDayStatus(plan, items, TUE, 'SAN_LUIS_POTOSI').late).toBe(true);
    expect(routeDayStatus(plan, items, MON, 'SAN_LUIS_POTOSI').late).toBe(false);
  });

  test('palletsFor: ceil y mínimo 1; sin ppp → 1', () => {
    expect(palletsFor(SLP_PART, SLP, 1750)).toBe(70);
    expect(palletsFor(SLP_PART, SLP, 1)).toBe(1);
    expect(palletsFor(SLP_PART, SLP, 0)).toBe(0);
    expect(palletsFor('84000999', 'GM SILAO', 500)).toBe(1);
  });

  test('truckOccupancy: Silao con override de terminación usa sus palletsPerTruck', () => {
    expect(palletsPerTruckFor('85123456', 'GM SILAO')).toBe(22);
    expect(palletsPerTruckFor('84000999', 'GM SILAO')).toBe(26);
    expect(palletsPerTruckFor(SLP_PART, SLP)).toBe(56);
    expect(truckOccupancy(truck(WED, 'SILAO', [line('85123456', 'GM SILAO', 264, 11)]))).toBeCloseTo(0.5);
    expect(truckOccupancy(truck(WED, 'SILAO', [line('84000910', 'GM SILAO', 512, 16), line('84000999', 'GM SILAO', 100, 13)]))).toBeCloseTo(1);
  });

  test('routeDayStatus: 70 tarimas en SLP y un camión de 56 → 14 pendientes', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1750)] });
    const plan = { ...emptyPlan('2026-11-30', DAYS), trucks: [truck(WED, 'SAN_LUIS_POTOSI', [line(SLP_PART, SLP, 1400, 56)])] };
    expect(routeDayStatus(plan, items, WED, 'SAN_LUIS_POTOSI')).toEqual({
      day: WED, routeKey: 'SAN_LUIS_POTOSI', trucks: 1, demandPieces: 1750, plannedPieces: 1400,
      pendingPieces: 350, pendingPallets: 14, extraPallets: 0, surplusPieces: 0, late: false,
    });
  });

  test('routeDayStatus: extra y sobrante; llegada después del dueDay es tarde', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = {
      ...emptyPlan('2026-11-30', DAYS),
      trucks: [truck(WED, 'SAN_LUIS_POTOSI', [line(SLP_PART, SLP, 150, 6), line(SLP_PART, SLP, 50, 2, true)])],
    };
    const s = routeDayStatus(plan, items, WED, 'SAN_LUIS_POTOSI');
    expect(s).toMatchObject({ pendingPieces: 0, pendingPallets: 0, surplusPieces: 50, extraPallets: 2, late: false });

    const late = { ...plan, moves: [move(SLP_PART, SLP, 100, WED, FRI)] };
    expect(routeDayStatus(late, items, FRI, 'SAN_LUIS_POTOSI')).toMatchObject({ demandPieces: 100, pendingPallets: 4, late: true });
    expect(routeDayStatus(late, items, WED, 'SAN_LUIS_POTOSI')).toMatchObject({ demandPieces: 0, late: false });
  });

  test('routeDayStatus: día sin demanda regresa ceros y no truena', () => {
    expect(routeDayStatus(emptyPlan('2026-11-30', DAYS), [], '20261205', 'SAN_LUIS_POTOSI')).toEqual({
      day: '20261205', routeKey: 'SAN_LUIS_POTOSI', trucks: 0, demandPieces: 0, plannedPieces: 0,
      pendingPieces: 0, pendingPallets: 0, extraPallets: 0, surplusPieces: 0, late: false,
    });
  });

  test('weekTotals: 14 tarimas pendientes en SLP → falta 1 camión', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1750)] });
    const plan = { ...emptyPlan('2026-11-30', DAYS), trucks: [truck(WED, 'SAN_LUIS_POTOSI', [line(SLP_PART, SLP, 1400, 56)])] };
    expect(weekTotals(plan, items)).toEqual([
      { routeKey: 'SAN_LUIS_POTOSI', demandPieces: 1750, plannedPieces: 1400, pendingPallets: 14, extraPallets: 0, surplusPieces: 0, trucksMissing: 1, loadedPallets: 56 },
    ]);
    const full = { ...plan, trucks: [...plan.trucks, { ...truck(WED, 'SAN_LUIS_POTOSI', [line(SLP_PART, SLP, 350, 14)]), id: 't2' }] };
    expect(weekTotals(full, items)[0]).toMatchObject({ trucksMissing: 0 });
  });

  test('pendingPartsFor: piezas por parte, resta líneas no extra, mayor primero', () => {
    const items = weekDemandItems({ [WED]: [o('A', SLP, 100), o('B', SLP, 300)] });
    const plan = { ...emptyPlan('2026-11-30', DAYS), trucks: [truck(WED, 'SAN_LUIS_POTOSI', [line('B', SLP, 50, 2), line('A', SLP, 100, 4, true)])] };
    expect(pendingPartsFor(plan, items, WED, 'SAN_LUIS_POTOSI')).toEqual([
      { partCode: 'B', gmDestination: SLP, pieces: 250 },
      { partCode: 'A', gmDestination: SLP, pieces: 100 },
    ]);
  });
});

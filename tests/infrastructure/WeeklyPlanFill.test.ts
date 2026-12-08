import { describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import {
  effectiveDemand,
  emptyPlan,
  routeDayStatus,
  truckOccupancy,
  weekDemandItems,
  type DemandItem,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';
import { fillTruck, refillDay, removeTrucks, setTruckCount, takeDemand } from '@infrastructure/weekly/WeeklyPlanFill';
import { movePallets } from '@infrastructure/weekly/WeeklyPlanMoves';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const WED = '20261202';
const THU = '20261203';
const FRI = '20261204';
const SAT = '20261205';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SPRING = 'GM SPRINGHILL';
const SPRING_ROUTE = 'SPRINGHILL_FACTORY_ZERO';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}
function line(partCode: string, gmDestination: string, pieces: number, pallets: number, pinned = false, extra = false): WeeklyLine {
  return { id: `l-${partCode}-${pieces}`, partCode, gmDestination, pieces, pallets, pinned, extra };
}
function truck(id: string, day: string, routeKey: string, lines: WeeklyLine[]): WeeklyTruck {
  return { id, day, routeKey, trailerTypeId: '53', lines };
}
const plan0 = (): WeeklyPlan => emptyPlan('2026-11-30', DAYS);
const trucksOf = (p: WeeklyPlan, day: string, route: string) => p.trucks.filter((t) => t.day === day && t.routeKey === route);
const pallets = (t: WeeklyTruck) => t.lines.reduce((s, l) => s + l.pallets, 0);

describe('WeeklyPlanFill', () => {
  const items70 = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1750)] }); // 70 tarimas

  test('dos camiones a SLP con 70 tarimas → 56 + 14, pendiente 0', () => {
    const p = setTruckCount(plan0(), items70, WED, SLP_ROUTE, 2, '53');
    const ts = trucksOf(p, WED, SLP_ROUTE);
    expect(ts.map(pallets)).toEqual([56, 14]);
    expect(ts.map((t) => t.trailerTypeId)).toEqual(['53', '53']);
    expect(ts[0]!.lines[0]).toMatchObject({ pieces: 1400, pinned: false, extra: false });
    expect(routeDayStatus(p, items70, WED, SLP_ROUTE)).toMatchObject({ pendingPallets: 0, pendingPieces: 0, trucks: 2 });
    expect(p.moves).toEqual([]);
  });

  test('un camión → 56 y pendiente 14; no crea moves', () => {
    const p = setTruckCount(plan0(), items70, WED, SLP_ROUTE, 1, '53');
    expect(trucksOf(p, WED, SLP_ROUTE).map(pallets)).toEqual([56]);
    expect(routeDayStatus(p, items70, WED, SLP_ROUTE).pendingPallets).toBe(14);
    expect(p.moves).toEqual([]);
  });

  test('bajar de 2 a 1 camión regresa 14 tarimas a pendiente', () => {
    const two = setTruckCount(plan0(), items70, WED, SLP_ROUTE, 2, '53');
    const one = setTruckCount(two, items70, WED, SLP_ROUTE, 1, '53');
    expect(trucksOf(one, WED, SLP_ROUTE).map(pallets)).toEqual([56]);
    expect(routeDayStatus(one, items70, WED, SLP_ROUTE).pendingPallets).toBe(14);
  });

  test('bajar quita primero los camiones vacíos', () => {
    const p: WeeklyPlan = {
      ...plan0(),
      trucks: [
        truck('a', WED, SLP_ROUTE, [line(SLP_PART, SLP, 100, 4)]),
        truck('b', WED, SLP_ROUTE, []),
        truck('c', WED, SLP_ROUTE, [line(SLP_PART, SLP, 50, 2)]),
      ],
    };
    expect(setTruckCount(p, items70, WED, SLP_ROUTE, 2, '53').trucks.map((t) => t.id)).toEqual(['a', 'c']);
    expect(setTruckCount(p, items70, WED, SLP_ROUTE, 1, '53').trucks.map((t) => t.id)).toEqual(['a']);
  });

  test('las líneas fijadas sobreviven a refillDay', () => {
    const pinned = line(SLP_PART, SLP, 250, 10, true);
    const p: WeeklyPlan = {
      ...plan0(),
      trucks: [truck('a', WED, SLP_ROUTE, [pinned, line(SLP_PART, SLP, 25, 1)]), truck('b', WED, SLP_ROUTE, [])],
    };
    const r = refillDay(p, items70, WED, SLP_ROUTE);
    const [a, b] = trucksOf(r, WED, SLP_ROUTE);
    expect(a!.lines[0]).toEqual(pinned);
    expect(pallets(a!)).toBe(56); // 10 fijadas + 46
    expect(pallets(b!)).toBe(14);
    expect(routeDayStatus(r, items70, WED, SLP_ROUTE).pendingPallets).toBe(0);
    expect(r.moves).toEqual([]);
  });

  test('refillDay: una parte que cabe completa no se parte; mayores primero', () => {
    const items = weekDemandItems({ [WED]: [o('A', SLP, 500), o('B', SLP, 1000)] }); // 20 y 40 tarimas
    const p: WeeklyPlan = { ...plan0(), trucks: [truck('a', WED, SLP_ROUTE, []), truck('b', WED, SLP_ROUTE, [])] };
    const r = refillDay(p, items, WED, SLP_ROUTE);
    const [a, b] = trucksOf(r, WED, SLP_ROUTE);
    expect(a!.lines.map((l) => [l.partCode, l.pallets])).toEqual([['B', 40]]);
    expect(b!.lines.map((l) => [l.partCode, l.pallets])).toEqual([['A', 20]]);
  });

  test('fillTruck(1): SLP con 14 tarimas y jueves con 30 → un move de 30, 12 extra, ocupación 1', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 350)], [THU]: [o(SLP_PART, SLP, 750)] });
    const p0 = setTruckCount(plan0(), items, WED, SLP_ROUTE, 1, '53');
    const t = trucksOf(p0, WED, SLP_ROUTE)[0]!;
    expect(pallets(t)).toBe(14);
    const r = fillTruck(p0, items, t.id, 1, true);
    expect(r.plan.moves).toHaveLength(1);
    expect(r.plan.moves[0]).toMatchObject({ partCode: SLP_PART, gmDestination: SLP, pieces: 750, fromDay: THU, toDay: WED, dueDay: THU });
    expect(r.advancedPieces).toBe(750);
    expect(r.extraPallets).toBe(12);
    expect(r.blockedAdvance).toBe(false);
    const nt = r.plan.trucks.find((x) => x.id === t.id)!;
    expect(truckOccupancy(nt)).toBeCloseTo(1, 9);
    expect(nt.lines.filter((l) => l.extra)).toEqual([expect.objectContaining({ pallets: 12, pieces: 300, pinned: true })]);
    expect(nt.lines.find((l) => !l.extra && l.pieces === 750)).toMatchObject({ pinned: true, pallets: 30 });
    expect(routeDayStatus(r.plan, items, THU, SLP_ROUTE).demandPieces).toBe(0);
    expect(routeDayStatus(r.plan, items, WED, SLP_ROUTE)).toMatchObject({ pendingPallets: 0, extraPallets: 12 });
    expect(p0.moves).toEqual([]); // no muta la entrada
  });

  test('fillTruck(0.5) en un camión vacío sin demanda → 28 tarimas extra', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1000)] });
    const p = { ...plan0(), trucks: [truck('s', SAT, SLP_ROUTE, [])] };
    const r = fillTruck(p, items, 's', 0.5, true);
    expect(r.extraPallets).toBe(28);
    expect(r.advancedPieces).toBe(0);
    expect(r.plan.moves).toEqual([]);
    expect(truckOccupancy(r.plan.trucks[0]!)).toBeCloseTo(0.5, 9);
  });

  test('extra proporcional a la demanda semanal (mayor residuo)', () => {
    // A: 75% de la semana, B: 25% → 28 tarimas = 21 + 7
    const items = weekDemandItems({ [WED]: [o('A', SLP, 750)], [THU]: [o('B', SLP, 250)] });
    const p = { ...plan0(), trucks: [truck('s', SAT, SLP_ROUTE, [])] };
    const r = fillTruck(p, items, 's', 0.5, true);
    const ex = r.plan.trucks[0]!.lines.filter((l) => l.extra).map((l) => [l.partCode, l.pallets, l.pieces]);
    expect(ex).toEqual(expect.arrayContaining([['A', 21, 525], ['B', 7, 175]]));
    expect(r.extraPallets).toBe(28);
  });

  test('sin allowExtra no pone extra', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1000)] });
    const p = { ...plan0(), trucks: [truck('s', SAT, SLP_ROUTE, [])] };
    const r = fillTruck(p, items, 's', 1, false);
    expect(r).toMatchObject({ extraPallets: 0, advancedPieces: 0, blockedAdvance: false });
    expect(r.plan.trucks[0]!.lines).toEqual([]);
  });

  // Ronda 4b: Springhill / Factory Zero es carga suelta (sin capacidad); Llenar no tiene meta, así
  // que no intenta adelantar (antes: blockedAdvance) y solo carga el pendiente del día.
  test('Springhill (carga suelta) con demanda el jueves → no intenta adelantar, sin moves ni líneas', () => {
    const items = weekDemandItems({ [THU]: [o('P1', SPRING, 180)] });
    const p = { ...plan0(), trucks: [truck('w', WED, SPRING_ROUTE, [])] };
    const r = fillTruck(p, items, 'w', 1, false);
    expect(r.blockedAdvance).toBe(false);
    expect(r.plan.moves).toEqual([]);
    expect(r.advancedPieces).toBe(0);
    expect(r.plan.trucks[0]!.lines).toEqual([]);
  });

  test('Review Focus 2 (Ronda 5): destino desconocido = carga suelta, sin capacidad inventada', () => {
    // Antes se suponía capacidad 26; Ronda 5: sin regla de capacidad no se inventa, todo cabe.
    const parts = Array.from({ length: 27 }, (_, i) => o(`X${String(i).padStart(2, '0')}`, 'PLANTA MARCIANA', 500 + i));
    const items = weekDemandItems({ [WED]: parts });
    const route = items[0]!.routeKey;
    const p = setTruckCount(plan0(), items, WED, route, 1, '53');
    const t = trucksOf(p, WED, route)[0]!;
    expect(t.lines).toHaveLength(27);
    expect(t.lines.every((l) => l.pallets === 1)).toBe(true);
    expect(t.lines[0]).toMatchObject({ partCode: 'X26', pieces: 526 }); // mayor primero, en piezas
    expect(truckOccupancy(t)).toBe(0);
    expect(routeDayStatus(p, items, WED, route)).toMatchObject({ pendingPallets: 0, pendingPieces: 0 });
  });

  test('takeDemand: un move por cubeta dueDay y tope en la cubeta', () => {
    const items: DemandItem[] = [
      { partCode: 'A', gmDestination: SLP, routeKey: SLP_ROUTE, pieces: 50, dueDay: THU },
      { partCode: 'A', gmDestination: SLP, routeKey: SLP_ROUTE, pieces: 100, dueDay: FRI },
    ];
    const pre = [{ id: 'm0', partCode: 'A', gmDestination: SLP, pieces: 100, fromDay: FRI, toDay: THU, dueDay: FRI }];
    const ms = takeDemand(items, pre, THU, 'a', SLP, 500, WED);
    expect(ms.map((m) => [m.pieces, m.dueDay, m.fromDay, m.toDay])).toEqual([
      [50, THU, THU, WED],
      [100, FRI, THU, WED],
    ]);
    const after = [...pre, ...ms];
    expect(effectiveDemand(items, after, THU)).toEqual([]);
    expect(effectiveDemand(items, after, WED).reduce((s, it) => s + it.pieces, 0)).toBe(150);
    expect(takeDemand(items, pre, THU, 'A', SLP, 60, WED).map((m) => m.pieces)).toEqual([50, 10]);
  });

  test('setTruckCount con count no finito no cambia el plan', () => {
    const p = setTruckCount(plan0(), items70, WED, SLP_ROUTE, 1, '53');
    expect(setTruckCount(p, items70, WED, SLP_ROUTE, Number.NaN, '53')).toBe(p);
    expect(setTruckCount(p, items70, WED, SLP_ROUTE, Number.POSITIVE_INFINITY, '53')).toBe(p);
  });

  test('fillTruck en camión vacío toma primero el pendiente del mismo día (sin fijar)', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 500)], [THU]: [o(SLP_PART, SLP, 2000)] });
    const p = { ...plan0(), trucks: [truck('e', WED, SLP_ROUTE, [])] };
    const r = fillTruck(p, items, 'e', 1, false);
    const ls = r.plan.trucks[0]!.lines;
    expect(ls[0]).toMatchObject({ pieces: 500, pallets: 20, pinned: false, extra: false });
    expect(ls[1]).toMatchObject({ pieces: 900, pallets: 36, pinned: true, extra: false });
    expect(r.advancedPieces).toBe(900);
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 900, fromDay: THU, toDay: WED })]);
  });

  // Ronda 4b: sin capacidad no hay "lo que falta para llenar": allowExtra no agrega extra
  // (antes 26 tarimas extra contra la capacidad por omisión de 26).
  test('Springhill (carga suelta) con allowExtra → sin extra, sin moves', () => {
    const items = weekDemandItems({ [THU]: [o('P1', SPRING, 180)] });
    const p = { ...plan0(), trucks: [truck('w', WED, SPRING_ROUTE, [])] };
    const r = fillTruck(p, items, 'w', 1, true);
    expect(r).toMatchObject({ blockedAdvance: false, extraPallets: 0 });
    expect(r.plan.moves).toEqual([]);
    expect(r.plan.trucks[0]!.lines).toEqual([]);
  });

  describe('quitar un camión regresa lo que adelantó', () => {
    const items3000 = weekDemandItems({ [THU]: [o(SLP_PART, SLP, 3000)] });
    const sum = (p: WeeklyPlan, day: string) => effectiveDemand(items3000, p.moves, day).reduce((s, it) => s + it.pieces, 0);
    const filledMonday = () => {
      const p = { ...plan0(), trucks: [truck('m', MON, SLP_ROUTE, [])] };
      const r = fillTruck(p, items3000, 'm', 1, false);
      expect(r.advancedPieces).toBe(1400);
      expect(sum(r.plan, MON)).toBe(1400);
      expect(sum(r.plan, THU)).toBe(1600);
      return r.plan;
    };

    test('removeTrucks: el lunes queda sin pendiente y el jueves vuelve a 3000', () => {
      const p = filledMonday();
      const out = removeTrucks(p, items3000, new Set(['m']));
      expect(out.trucks).toEqual([]);
      expect(sum(out, MON)).toBe(0);
      expect(sum(out, THU)).toBe(3000);
      expect(routeDayStatus(out, items3000, MON, SLP_ROUTE)).toMatchObject({ pendingPallets: 0, demandPieces: 0 });
      // Los moves originales se conservan; el regreso se anexa al final.
      expect(out.moves.slice(0, p.moves.length)).toEqual(p.moves);
      expect(out.moves.at(-1)).toMatchObject({ fromDay: MON, toDay: THU, dueDay: THU, pieces: 1400 });
    });

    test('setTruckCount a 0 también regresa el adelanto', () => {
      const out = setTruckCount(filledMonday(), items3000, MON, SLP_ROUTE, 0, '53');
      expect(sum(out, MON)).toBe(0);
      expect(sum(out, THU)).toBe(3000);
    });

    test('con tope en las piezas de la línea: lo que ya se sacó del camión se queda donde está', () => {
      const p = filledMonday();
      const lineId = p.trucks[0]!.lines[0]!.id;
      // 16 de las 56 tarimas van a pendiente del lunes (acción de Jarek): se quedan el lunes.
      const moved = movePallets(p, items3000, { kind: 'line', truckId: 'm', lineId, pallets: 16 }, { kind: 'pending', day: MON });
      if (!moved.ok) throw new Error(moved.reason);
      const out = removeTrucks(moved.plan, items3000, new Set(['m']));
      expect(sum(out, MON)).toBe(400);
      expect(sum(out, THU)).toBe(2600);
    });

    test('arrastrar del pendiente del jueves al camión del lunes y quitar el camión lo regresa', () => {
      const p = { ...plan0(), trucks: [truck('m', MON, SLP_ROUTE, [])] };
      const r = movePallets(p, items3000, { kind: 'pending', day: THU, partCode: SLP_PART, gmDestination: SLP, pallets: 10 }, { kind: 'truck', truckId: 'm' });
      if (!r.ok) throw new Error(r.reason);
      expect(sum(r.plan, MON)).toBe(250);
      const out = removeTrucks(r.plan, items3000, new Set(['m']));
      expect(sum(out, MON)).toBe(0);
      expect(sum(out, THU)).toBe(3000);
    });
  });
});

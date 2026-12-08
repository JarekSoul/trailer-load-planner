import { describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import { emptyPlan, pendingPartsFor, weekDemandItems, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';
import { addTruck, setTruckCount } from '@infrastructure/weekly/WeeklyPlanFill';
import { movePallets, otherDaysLoaded } from '@infrastructure/weekly/WeeklyPlanMoves';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const plan0 = (): WeeklyPlan => emptyPlan('2026-11-30', DAYS);

describe('addTruck', () => {
  test('agrega un camión, rellena con el pendiente del día y regresa su id', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 250)] });
    const { plan, truckId } = addTruck(plan0(), items, MON, SLP_ROUTE, '53');
    expect(plan.trucks).toHaveLength(1);
    expect(plan.trucks[0]).toMatchObject({ id: truckId, day: MON, routeKey: SLP_ROUTE });
    expect(plan.trucks[0]!.lines).toEqual([expect.objectContaining({ pieces: 250 })]);
    expect(plan.moves).toEqual([]);
  });

  test('con camiones ya existentes agrega uno más (como subir el conteo)', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 250)] });
    const one = setTruckCount(plan0(), items, MON, SLP_ROUTE, 1, '53');
    const { plan, truckId } = addTruck(one, items, MON, SLP_ROUTE, '53');
    expect(plan.trucks).toHaveLength(2);
    expect(plan.trucks[0]!.id).toBe(one.trucks[0]!.id);
    expect(plan.trucks[0]!.lines).toEqual([expect.objectContaining({ pieces: 250 })]);
    expect(plan.trucks[1]!.id).toBe(truckId);
  });
});

describe('otherDaysLoaded', () => {
  test('lista los camiones con carga de los otros días de las rutas (sin el día visto; ninguno bloqueado)', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 250)], [TUE]: [o(SLP_PART, SLP, 500)], [WED]: [o(SLP_PART, SLP, 100)] });
    let plan = setTruckCount(plan0(), items, MON, SLP_ROUTE, 1, '53');
    plan = setTruckCount(plan, items, TUE, SLP_ROUTE, 2, '53');
    plan = setTruckCount(plan, items, WED, SLP_ROUTE, 1, '53');
    const out = otherDaysLoaded(plan, MON, [SLP_ROUTE]);
    // Martes: solo el camión 1 lleva carga (500 pzs caben en uno); el 2 va vacío y no se lista.
    // Miércoles (antes bloqueado en esta prueba) también aparece: ningún día se bloquea.
    const wed = plan.trucks.find((t) => t.day === WED)!;
    expect(out).toEqual([
      { day: TUE, routeKey: SLP_ROUTE, trucks: [{ truckId: plan.trucks[1]!.id, index: 1, lines: plan.trucks[1]!.lines }] },
      { day: WED, routeKey: SLP_ROUTE, trucks: [{ truckId: wed.id, index: 1, lines: wed.lines }] },
    ]);
  });
});

describe('pasar línea de mañana a hoy', () => {
  test('mueve piezas, mañana no se rellena sola y su pendiente no cambia', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 250)], [TUE]: [o(SLP_PART, SLP, 500)] });
    let plan = setTruckCount(plan0(), items, MON, SLP_ROUTE, 1, '53');
    plan = setTruckCount(plan, items, TUE, SLP_ROUTE, 1, '53');
    const tue = plan.trucks[1]!;
    const r = movePallets(plan, items, { kind: 'line', truckId: tue.id, lineId: tue.lines[0]!.id, pallets: 0, pieces: 300 }, { kind: 'pending', day: MON });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.trucks[1]!.lines).toEqual([expect.objectContaining({ pieces: 200 })]);
    expect(pendingPartsFor(r.plan, items, TUE, SLP_ROUTE)).toEqual([]);
    expect(pendingPartsFor(r.plan, items, MON, SLP_ROUTE)).toEqual([expect.objectContaining({ pieces: 300 })]);
    expect(r.plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 300, dueDay: TUE })]);
  });
});

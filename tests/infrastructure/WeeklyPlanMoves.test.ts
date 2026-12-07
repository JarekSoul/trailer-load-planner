import { describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import {
  effectiveDemand,
  emptyPlan,
  pendingPartsFor,
  weekDemandItems,
  type DemandItem,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';
import {
  capSourceToTruck,
  movePallets,
  moveWarnings,
  otherDaysPending,
  quantityOptions,
  sourceBlock,
  type MoveOutcome,
} from '@infrastructure/weekly/WeeklyPlanMoves';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const TUE = '20261201';
const THU = '20261203';
const WED = '20261202';
const FRI = '20261204';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SPRING = 'GM SPRINGHILL';
const SPRING_ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SPRING_PART = '84000001';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}
function line(id: string, partCode: string, gmDestination: string, pieces: number, pallets: number, pinned = false, extra = false): WeeklyLine {
  return { id, partCode, gmDestination, pieces, pallets, pinned, extra };
}
function truck(id: string, day: string, routeKey: string, lines: WeeklyLine[]): WeeklyTruck {
  return { id, day, routeKey, trailerTypeId: '53', lines };
}
const withTrucks = (trucks: WeeklyTruck[]): WeeklyPlan => ({ ...emptyPlan('2026-11-30', DAYS), trucks });
const ok = (r: MoveOutcome) => {
  if (!r.ok) throw new Error(`esperaba ok, fue ${r.reason}`);
  return r;
};
const truckOf = (p: WeeklyPlan, id: string) => p.trucks.find((t) => t.id === id)!;
const pendingPieces = (p: WeeklyPlan, items: DemandItem[], day: string, route: string) =>
  pendingPartsFor(p, items, day, route).reduce((s, x) => s + x.pieces, 0);

describe('movePallets — caminos exitosos', () => {
  test('mismo día camión → camión: sin moves, línea destino fijada', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)]), truck('b', WED, SLP_ROUTE, [])]);
    const before = JSON.stringify(plan);
    const r = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 2 }, { kind: 'truck', truckId: 'b' }));
    expect(r.late).toBe(false);
    expect(r.plan.moves).toEqual([]);
    expect(truckOf(r.plan, 'a').lines).toEqual([line('l1', SLP_PART, SLP, 50, 2)]);
    expect(truckOf(r.plan, 'b').lines).toEqual([expect.objectContaining({ partCode: SLP_PART, gmDestination: SLP, pieces: 50, pallets: 2, pinned: true, extra: false })]);
    expect(JSON.stringify(plan)).toBe(before); // puro
  });

  test('adelantar de viernes a miércoles: move FRI→WED, línea fijada, no late', () => {
    const items = weekDemandItems({ [FRI]: [o(SLP_PART, SLP, 250)] });
    const plan = withTrucks([truck('w', WED, SLP_ROUTE, [])]);
    const r = ok(
      movePallets(plan, items, { kind: 'pending', day: FRI, partCode: SLP_PART, gmDestination: SLP, pallets: 4 }, { kind: 'truck', truckId: 'w' }),
    );
    expect(r.late).toBe(false);
    expect(r.plan.moves).toEqual([expect.objectContaining({ partCode: SLP_PART, gmDestination: SLP, pieces: 100, fromDay: FRI, toDay: WED, dueDay: FRI })]);
    expect(truckOf(r.plan, 'w').lines).toEqual([expect.objectContaining({ pieces: 100, pallets: 4, pinned: true, extra: false })]);
    expect(pendingPieces(r.plan, items, FRI, SLP_ROUTE)).toBe(150);
    expect(pendingPieces(r.plan, items, WED, SLP_ROUTE)).toBe(0);
  });

  test('recorrer de lunes a martes → late: true', () => {
    const items = weekDemandItems({ [MON]: [o(SLP_PART, SLP, 100)] });
    const r = ok(
      movePallets(withTrucks([]), items, { kind: 'pending', day: MON, partCode: SLP_PART, gmDestination: SLP, pallets: 2 }, { kind: 'pending', day: TUE }),
    );
    expect(r.late).toBe(true);
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 50, fromDay: MON, toDay: TUE, dueDay: MON })]);
    expect(effectiveDemand(items, r.plan.moves, TUE)).toEqual([expect.objectContaining({ pieces: 50, dueDay: MON })]);
  });

  test('mandar a removed: el pendiente baja', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 250)] });
    const r = ok(
      movePallets(withTrucks([]), items, { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 3 }, { kind: 'removed' }),
    );
    expect(r.late).toBe(false);
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 75, fromDay: WED, toDay: 'REMOVED', dueDay: WED })]);
    expect(pendingPieces(r.plan, items, WED, SLP_ROUTE)).toBe(175);
  });

  test('línea a removed: baja la línea y la demanda del día', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)])]);
    const r = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 4 }, { kind: 'removed' }));
    expect(truckOf(r.plan, 'a').lines).toEqual([]);
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 100, toDay: 'REMOVED' })]);
    expect(pendingPieces(r.plan, items, WED, SLP_ROUTE)).toBe(0);
  });

  test('la tarima parcial lleva el residuo', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 110)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 110, 5)]), truck('b', WED, SLP_ROUTE, [])]);
    const all = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 5 }, { kind: 'truck', truckId: 'b' }));
    expect(truckOf(all.plan, 'a').lines).toEqual([]);
    expect(truckOf(all.plan, 'b').lines).toEqual([expect.objectContaining({ pieces: 110, pallets: 5 })]);

    const four = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 4 }, { kind: 'truck', truckId: 'b' }));
    expect(truckOf(four.plan, 'a').lines).toEqual([line('l1', SLP_PART, SLP, 10, 1)]);
    expect(truckOf(four.plan, 'b').lines).toEqual([expect.objectContaining({ pieces: 100, pallets: 4 })]);
  });

  test('pendiente con más tarimas de las que hay: lleva solo lo pendiente', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 60)] });
    const plan = withTrucks([truck('b', WED, SLP_ROUTE, [])]);
    const r = ok(
      movePallets(plan, items, { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 9 }, { kind: 'truck', truckId: 'b' }),
    );
    expect(r.plan.moves).toEqual([]);
    expect(truckOf(r.plan, 'b').lines).toEqual([expect.objectContaining({ pieces: 60, pallets: 3, pinned: true })]);
  });

  test('línea de camión a pendiente del mismo día: solo baja la línea', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)])]);
    const r = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 1 }, { kind: 'pending', day: WED }));
    expect(r.plan.moves).toEqual([]);
    expect(truckOf(r.plan, 'a').lines).toEqual([line('l1', SLP_PART, SLP, 75, 3)]);
    expect(pendingPieces(r.plan, items, WED, SLP_ROUTE)).toBe(25);
  });

  test('línea extra a otro día: sin moves y sigue extra', () => {
    const items = weekDemandItems({ [FRI]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('x', SLP_PART, SLP, 50, 2, true, true)]), truck('f', FRI, SLP_ROUTE, [])]);
    const r = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'x', pallets: 2 }, { kind: 'truck', truckId: 'f' }));
    expect(r.plan.moves).toEqual([]);
    expect(r.late).toBe(false);
    expect(truckOf(r.plan, 'a').lines).toEqual([]);
    expect(truckOf(r.plan, 'f').lines).toEqual([expect.objectContaining({ pieces: 50, pallets: 2, pinned: true, extra: true })]);
  });

  test('línea extra a removed: solo se borra', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('x', SLP_PART, SLP, 50, 2, true, true)])]);
    const r = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'x', pallets: 2 }, { kind: 'removed' }));
    expect(r.plan.moves).toEqual([]);
    expect(truckOf(r.plan, 'a').lines).toEqual([]);
  });
});

describe('movePallets — rechazos (el plan no cambia)', () => {
  test('NO_ADVANCE: adelantar a un destino que no lo permite', () => {
    const items = weekDemandItems({ [FRI]: [o(SPRING_PART, SPRING, 180)] });
    const plan = withTrucks([truck('s', WED, SPRING_ROUTE, [])]);
    const before = JSON.stringify(plan);
    const r = movePallets(plan, items, { kind: 'pending', day: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 2 }, { kind: 'truck', truckId: 's' });
    expect(r).toEqual({ ok: false, reason: 'NO_ADVANCE' });
    expect(JSON.stringify(plan)).toBe(before);
  });

  test('recorrer hacia adelante a un destino sin adelanto sí se permite', () => {
    const items = weekDemandItems({ [WED]: [o(SPRING_PART, SPRING, 180)] });
    const r = movePallets(withTrucks([]), items, { kind: 'pending', day: WED, partCode: SPRING_PART, gmDestination: SPRING, pallets: 2 }, { kind: 'pending', day: FRI });
    expect(r).toMatchObject({ ok: true, late: true });
  });

  test('OVER_CAPACITY: el camión destino se pasa de 1', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1500)] });
    const plan = withTrucks([
      truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)]),
      truck('b', WED, SLP_ROUTE, [line('l2', SLP_PART, SLP, 1375, 55)]),
    ]);
    expect(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 2 }, { kind: 'truck', truckId: 'b' })).toEqual({
      ok: false,
      reason: 'OVER_CAPACITY',
    });
    expect(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 1 }, { kind: 'truck', truckId: 'b' }).ok).toBe(true);
  });

  test('ROUTE_MISMATCH: camión de otra ruta', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 200)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)]), truck('s', WED, SPRING_ROUTE, [])]);
    expect(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 1 }, { kind: 'truck', truckId: 's' })).toEqual({
      ok: false,
      reason: 'ROUTE_MISMATCH',
    });
    expect(
      movePallets(plan, items, { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 1 }, { kind: 'truck', truckId: 's' }),
    ).toEqual({ ok: false, reason: 'ROUTE_MISMATCH' });
  });

  test('Ronda 4c: ningún día se bloquea — pendiente y líneas van a cualquier día (antes DAY_LOCKED)', () => {
    const items = weekDemandItems({ [FRI]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('w', WED, SLP_ROUTE, []), truck('f', FRI, SLP_ROUTE, [line('lf', SLP_PART, SLP, 50, 2)])]);
    const src = { kind: 'pending', day: FRI, partCode: SLP_PART, gmDestination: SLP, pallets: 1 } as const;
    expect(ok(movePallets(plan, items, src, { kind: 'truck', truckId: 'w' })).plan).not.toBe(plan);
    expect(ok(movePallets(plan, items, src, { kind: 'pending', day: WED })).plan).not.toBe(plan);
    expect(movePallets(plan, items, src, { kind: 'removed' }).ok).toBe(true);
    const lineSrc = { kind: 'line', truckId: 'f', lineId: 'lf', pallets: 1 } as const;
    expect(truckOf(ok(movePallets(plan, items, lineSrc, { kind: 'truck', truckId: 'w' })).plan, 'w').lines).toHaveLength(1);
    expect(truckOf(ok(movePallets(plan, items, lineSrc, { kind: 'pending', day: FRI })).plan, 'f').lines[0]!.pallets).toBe(1);
  });

  test('pendiente de un día embarcado (40 de 56) se mueve a un día abierto', () => {
    const items = weekDemandItems({ [TUE]: [o(SLP_PART, SLP, 1400)] });
    // Martes embarcado con 40 tarimas (1000 pzs): faltaron 16.
    const plan = withTrucks([truck('s', TUE, SLP_ROUTE, [line('ls', SLP_PART, SLP, 1000, 40, true)])]);
    expect(pendingPieces(plan, items, TUE, SLP_ROUTE)).toBe(400);
    const r = ok(movePallets(plan, items, { kind: 'pending', day: TUE, partCode: SLP_PART, gmDestination: SLP, pallets: 16 }, { kind: 'pending', day: WED }));
    expect(r.plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: WED, pieces: 400, dueDay: TUE })]);
    expect(pendingPieces(r.plan, items, TUE, SLP_ROUTE)).toBe(0);
    expect(pendingPieces(r.plan, items, WED, SLP_ROUTE)).toBe(400);
    expect(truckOf(r.plan, 's')).toEqual(truckOf(plan, 's'));
  });
});

describe('capSourceToTruck — soltar un bloque que no cabe completo', () => {
  test('pendiente de 20 tarimas sobre un camión con 50 → se mueven 6 de 20', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 500 + 1250)] });
    const plan = withTrucks([truck('b', WED, SLP_ROUTE, [line('l', SLP_PART, SLP, 1250, 50, true)])]);
    const src = { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 20 } as const;
    const capped = capSourceToTruck(plan, src, 'b');
    expect(capped).toEqual({ src: { ...src, pallets: 6 }, requested: 20, moved: 6 });
    const r = ok(movePallets(plan, items, capped.src, { kind: 'truck', truckId: 'b' }));
    expect(truckOf(r.plan, 'b').lines.at(-1)).toMatchObject({ pieces: 150, pallets: 6, pinned: true });
    expect(pendingPieces(r.plan, items, WED, SLP_ROUTE)).toBe(350);
  });

  test('línea de otro camión: cabe completa → sin cambio; camión lleno → sin cambio (movePallets la rechaza)', () => {
    const plan = withTrucks([
      truck('a', WED, SLP_ROUTE, [line('la', SLP_PART, SLP, 100, 4)]),
      truck('b', WED, SLP_ROUTE, []),
      truck('c', WED, SLP_ROUTE, [line('lc', SLP_PART, SLP, 1400, 56)]),
    ]);
    const src = { kind: 'line', truckId: 'a', lineId: 'la', pallets: 4 } as const;
    expect(capSourceToTruck(plan, src, 'b')).toEqual({ src, requested: 4, moved: 4 });
    expect(capSourceToTruck(plan, src, 'c')).toEqual({ src, requested: 4, moved: 4 });
    expect(movePallets(plan, [], src, { kind: 'truck', truckId: 'c' })).toEqual({ ok: false, reason: 'OVER_CAPACITY' });
  });
});

describe('movePallets — por piezas exactas', () => {
  test('pieces manda sobre pallets: 30 pzs de un pendiente de 250 a un camión', () => {
    const items = weekDemandItems({ [FRI]: [o(SLP_PART, SLP, 250)] });
    const plan = withTrucks([truck('w', WED, SLP_ROUTE, [])]);
    const r = ok(
      movePallets(plan, items, { kind: 'pending', day: FRI, partCode: SLP_PART, gmDestination: SLP, pallets: 10, pieces: 30 }, { kind: 'truck', truckId: 'w' }),
    );
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 30, fromDay: FRI, toDay: WED, dueDay: FRI })]);
    expect(truckOf(r.plan, 'w').lines).toEqual([expect.objectContaining({ pieces: 30, pallets: 2, pinned: true })]);
    expect(truckOf(r.plan, 'w').lines[0]!.moveIds).toEqual([r.plan.moves[0]!.id]);
    expect(pendingPieces(r.plan, items, FRI, SLP_ROUTE)).toBe(220);
  });

  test('pieces de una línea; más de lo que hay se topa en la línea', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)]), truck('b', WED, SLP_ROUTE, [])]);
    const some = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 4, pieces: 10 }, { kind: 'truck', truckId: 'b' }));
    expect(truckOf(some.plan, 'a').lines).toEqual([line('l1', SLP_PART, SLP, 90, 4)]);
    expect(truckOf(some.plan, 'b').lines).toEqual([expect.objectContaining({ pieces: 10, pallets: 1 })]);
    const all = ok(movePallets(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 1, pieces: 999 }, { kind: 'removed' }));
    expect(truckOf(all.plan, 'a').lines).toEqual([]);
    expect(all.plan.moves).toEqual([expect.objectContaining({ pieces: 100, toDay: 'REMOVED' })]);
  });

  test('pieces en 0 no mueve nada', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([]);
    const r = ok(movePallets(plan, items, { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 4, pieces: 0 }, { kind: 'removed' }));
    expect(r.plan).toBe(plan);
  });
});

describe('movePallets — opts (avisos con confirmación)', () => {
  test('allowAdvance deja adelantar Springhill: move con dueDay y moveIds', () => {
    const items = weekDemandItems({ [FRI]: [o(SPRING_PART, SPRING, 180)] });
    const plan = withTrucks([truck('s', WED, SPRING_ROUTE, [])]);
    const src = { kind: 'pending', day: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 10 } as const;
    expect(movePallets(plan, items, src, { kind: 'truck', truckId: 's' })).toEqual({ ok: false, reason: 'NO_ADVANCE' });
    const r = ok(movePallets(plan, items, src, { kind: 'truck', truckId: 's' }, { allowAdvance: true }));
    expect(r.late).toBe(false);
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 180, fromDay: FRI, toDay: WED, dueDay: FRI })]);
    expect(truckOf(r.plan, 's').lines).toEqual([expect.objectContaining({ pieces: 180, pallets: 10, extra: false, moveIds: [r.plan.moves[0]!.id] })]);
  });

  test('allowAdvance también deja adelantar Factory Zero a pendiente de otro día', () => {
    const items = weekDemandItems({ [THU]: [o(SPRING_PART, 'GM FACTORY ZERO', 48)] });
    const src = { kind: 'pending', day: THU, partCode: SPRING_PART, gmDestination: 'GM FACTORY ZERO', pallets: 2 } as const;
    expect(movePallets(withTrucks([]), items, src, { kind: 'pending', day: MON })).toEqual({ ok: false, reason: 'NO_ADVANCE' });
    const r = ok(movePallets(withTrucks([]), items, src, { kind: 'pending', day: MON }, { allowAdvance: true }));
    expect(r.plan.moves).toEqual([expect.objectContaining({ pieces: 48, fromDay: THU, toDay: MON, dueDay: THU })]);
  });

  test('allowOverCapacity deja el camión arriba de 100 %', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1500)] });
    const plan = withTrucks([
      truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)]),
      truck('b', WED, SLP_ROUTE, [line('l2', SLP_PART, SLP, 1375, 55)]),
    ]);
    const src = { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 4 } as const;
    expect(movePallets(plan, items, src, { kind: 'truck', truckId: 'b' })).toEqual({ ok: false, reason: 'OVER_CAPACITY' });
    const r = ok(movePallets(plan, items, src, { kind: 'truck', truckId: 'b' }, { allowOverCapacity: true }));
    expect(truckOf(r.plan, 'b').lines.reduce((s, l) => s + l.pallets, 0)).toBe(59);
    expect(truckOf(r.plan, 'a').lines).toEqual([]);
  });

  test('opts no quitan el candado duro de ruta distinta (ya no hay días bloqueados)', () => {
    const items = weekDemandItems({ [FRI]: [o(SLP_PART, SLP, 100)] });
    const plan = withTrucks([truck('w', WED, SLP_ROUTE, []), truck('s', WED, SPRING_ROUTE, [])]);
    const src = { kind: 'pending', day: FRI, partCode: SLP_PART, gmDestination: SLP, pallets: 1 } as const;
    const all = { allowAdvance: true, allowOverCapacity: true };
    expect(movePallets(plan, items, src, { kind: 'truck', truckId: 's' }, all)).toEqual({ ok: false, reason: 'ROUTE_MISMATCH' });
    expect(movePallets(plan, items, src, { kind: 'truck', truckId: 'w' }, all).ok).toBe(true);
  });
});

describe('moveWarnings — qué hay que confirmar antes de mover', () => {
  test('sin avisos, adelanto, sobrecupo con su %, y rechazo duro', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 1500)], [FRI]: [o(SPRING_PART, SPRING, 180)] });
    const plan = withTrucks([
      truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)]),
      truck('b', WED, SLP_ROUTE, [line('l2', SLP_PART, SLP, 1375, 55)]),
      truck('s', WED, SPRING_ROUTE, [line('ls', SPRING_PART, SPRING, 18 * 20, 20, true, true)]),
    ]);
    const lineSrc = { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 4 } as const;
    expect(moveWarnings(plan, items, { ...lineSrc, pallets: 1 }, { kind: 'truck', truckId: 'b' })).toEqual({ ok: true, advance: false, overCapacityPct: null });
    expect(moveWarnings(plan, items, lineSrc, { kind: 'truck', truckId: 'b' })).toEqual({ ok: true, advance: false, overCapacityPct: 105 });
    const spring = { kind: 'pending', day: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 10 } as const;
    // Ronda 4b: Springhill / Factory Zero es carga suelta (sin capacidad): 20 + 10 tarimas no es
    // sobrecupo (antes 115 % contra 26); solo queda el aviso de adelanto.
    expect(moveWarnings(plan, items, spring, { kind: 'truck', truckId: 's' })).toEqual({ ok: true, advance: true, overCapacityPct: null });
    expect(moveWarnings(plan, items, spring, { kind: 'truck', truckId: 'a' })).toEqual({ ok: false, reason: 'ROUTE_MISMATCH' });
  });
});

describe('quantityOptions — selector de cantidad', () => {
  test('camión vacío: medio = 700, completo = 1400, todas = el bloque', () => {
    const plan = withTrucks([truck('b', WED, SLP_ROUTE, [])]);
    expect(quantityOptions(plan, 'b', SLP_PART, SLP, 2000)).toEqual({ half: 700, full: 1400, all: 2000 });
  });

  test('camión con 10 tarimas: lo que falta para 50 % y para 100 %', () => {
    const plan = withTrucks([truck('b', WED, SLP_ROUTE, [line('l', SLP_PART, SLP, 250, 10)])]);
    expect(quantityOptions(plan, 'b', SLP_PART, SLP, 1300)).toEqual({ half: 450, full: 1150, all: 1300 });
  });

  test('bloque menor que medio camión: solo "Todas"', () => {
    const plan = withTrucks([truck('b', WED, SLP_ROUTE, [])]);
    expect(quantityOptions(plan, 'b', SLP_PART, SLP, 300)).toEqual({ all: 300 });
    // Entre medio y completo: medio + todas (completo se topa y da lo mismo que todas).
    expect(quantityOptions(plan, 'b', SLP_PART, SLP, 1000)).toEqual({ half: 700, all: 1000 });
  });

  test('camión que ya pasa de la mitad: sin "medio", solo completo y todas', () => {
    const plan = withTrucks([truck('b', WED, SLP_ROUTE, [line('l', SLP_PART, SLP, 1000, 40)])]);
    expect(quantityOptions(plan, 'b', SLP_PART, SLP, 2000)).toEqual({ full: 400, all: 2000 });
  });

  test('camión lleno: sin "completo"; camión desconocido o parte sin piezas por tarima: solo "Todas"', () => {
    const full = withTrucks([truck('b', WED, SLP_ROUTE, [line('l', SLP_PART, SLP, 1400, 56)])]);
    expect(quantityOptions(full, 'b', SLP_PART, SLP, 2000)).toEqual({ all: 2000 });
    expect(quantityOptions(full, 'nada', SLP_PART, SLP, 2000)).toEqual({ all: 2000 });
    expect(quantityOptions(full, 'b', 'X', 'DESTINO RARO', 50)).toEqual({ all: 50 });
  });
});

describe('sourceBlock / otherDaysPending', () => {
  test('piezas del bloque completo (línea o pendiente)', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 300)] });
    const plan = withTrucks([truck('a', WED, SLP_ROUTE, [line('l1', SLP_PART, SLP, 100, 4)])]);
    const block = { partCode: SLP_PART, gmDestination: SLP };
    expect(sourceBlock(plan, items, { kind: 'line', truckId: 'a', lineId: 'l1', pallets: 1 })).toEqual({ ...block, pieces: 100 });
    expect(sourceBlock(plan, items, { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 1 })).toEqual({ ...block, pieces: 200 });
    expect(sourceBlock(plan, items, { kind: 'line', truckId: 'zz', lineId: 'l1', pallets: 1 })).toBeUndefined();
  });

  test('pendiente de los otros días (también cerrados) para las rutas pedidas, agrupado por día', () => {
    const items = weekDemandItems({
      [MON]: [o(SLP_PART, SLP, 100)],
      [TUE]: [o(SLP_PART, SLP, 1400), o(SPRING_PART, SPRING, 36)],
      [WED]: [o(SLP_PART, SLP, 50)],
      [FRI]: [o(SLP_PART, SLP, 200)],
    });
    const plan = withTrucks([truck('f', FRI, SLP_ROUTE, [line('lf', SLP_PART, SLP, 200, 8)])]);
    const groups = otherDaysPending(plan, items, TUE, [SLP_ROUTE, SPRING_ROUTE]);
    // Lunes (aunque esté cerrado) se puede traer; martes es el día visto; viernes ya está cubierto.
    expect(groups).toEqual([
      { day: MON, routeKey: SLP_ROUTE, parts: [{ partCode: SLP_PART, gmDestination: SLP, pieces: 100 }] },
      { day: WED, routeKey: SLP_ROUTE, parts: [{ partCode: SLP_PART, gmDestination: SLP, pieces: 50 }] },
    ]);
    const wed = otherDaysPending(plan, items, WED, [SPRING_ROUTE, SLP_ROUTE]);
    expect(wed.map((g) => [g.day, g.routeKey])).toEqual([
      [MON, SLP_ROUTE],
      [TUE, SPRING_ROUTE],
      [TUE, SLP_ROUTE],
    ]);
  });
});

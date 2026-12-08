import { describe, expect, test } from 'vitest';
import { emptyPlan, type WeeklyLine, type WeeklyPlan, type WeeklyTruck } from '@infrastructure/weekly/WeeklyPlanModel';
import { weeklyDayToOrders, weeklyDayTrucks } from '@infrastructure/weekly/WeeklyToDaily';
import { weekKeyOf } from '@infrastructure/weekly/WeekCalendar';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const TUE = '20261201';

function line(partCode: string, gmDestination: string, pieces: number, pallets: number, extra = false): WeeklyLine {
  return { id: `l-${partCode}-${pieces}`, partCode, gmDestination, pieces, pallets, pinned: false, extra };
}
function truck(id: string, day: string, routeKey: string, lines: WeeklyLine[]): WeeklyTruck {
  return { id, day, routeKey, trailerTypeId: '53FT_SECA', lines };
}
const plan = (trucks: WeeklyTruck[]): WeeklyPlan => ({ ...emptyPlan('2026-11-30', DAYS), trucks });

describe('weeklyDayToOrders', () => {
  test('suma dos camiones con la misma parte en una sola orden (extra incluido)', () => {
    const p = plan([
      truck('t1', MON, 'SILAO', [line('NP-1', 'GM SILAO', 1000, 10), line('NP-2', 'GM SILAO', 50, 1)]),
      truck('t2', MON, 'SILAO', [line('NP-1', 'GM SILAO', 300, 3, true)]),
      truck('t3', TUE, 'SILAO', [line('NP-1', 'GM SILAO', 999, 9)]),
    ]);
    expect(weeklyDayToOrders(p, MON)).toEqual([
      { partCode: 'NP-1', destinationId: 'GM SILAO', destinationName: 'GM SILAO', pieces: 1300 },
      { partCode: 'NP-2', destinationId: 'GM SILAO', destinationName: 'GM SILAO', pieces: 50 },
    ]);
    expect(weeklyDayToOrders(p, '20261202')).toEqual([]);
  });

  test('ignora líneas sin piezas', () => {
    const p = plan([truck('t1', MON, 'SILAO', [line('NP-1', 'GM SILAO', 0, 0)])]);
    expect(weeklyDayToOrders(p, MON)).toEqual([]);
  });
});

describe('weeklyDayTrucks', () => {
  test('regresa los camiones del día en orden con su ruta, tipo y líneas', () => {
    const l1 = line('NP-1', 'GM SILAO', 1000, 10);
    const l2 = line('NP-3', 'GM RAMOS', 200, 2);
    const p = plan([
      truck('t1', MON, 'SILAO', [l1]),
      truck('t3', TUE, 'SILAO', [line('NP-1', 'GM SILAO', 999, 9)]),
      truck('t2', MON, 'RAMOS', [l2]),
    ]);
    expect(weeklyDayTrucks(p, MON)).toEqual([
      { routeKey: 'SILAO', trailerTypeId: '53FT_SECA', lines: [l1] },
      { routeKey: 'RAMOS', trailerTypeId: '53FT_SECA', lines: [l2] },
    ]);
  });
});

describe('weekKeyOf', () => {
  test('lunes de la semana del día (domingo → lunes anterior)', () => {
    expect(weekKeyOf('20261130')).toBe('2026-11-30');
    expect(weekKeyOf('20261205')).toBe('2026-11-30');
    expect(weekKeyOf('20261206')).toBe('2026-11-30');
    expect(weekKeyOf('20261201')).toBe('2026-11-30');
  });
});

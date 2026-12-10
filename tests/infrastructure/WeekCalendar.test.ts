import { describe, expect, test } from 'vitest';
import { slugify, type EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import { foldWeekDemand, nextShippingDay, planningToday, planningWeek } from '@infrastructure/weekly/WeekCalendar';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: slugify(dest), pieces };
}

describe('WeekCalendar', () => {
  test('lunes a jueves → semana actual', () => {
    expect(planningWeek('20261202')).toEqual({ weekKey: '2026-11-30', days: ['20261130','20261201','20261202','20261203','20261204','20261205'] });
  });
  // Ronda 7: antes viernes/sábado/domingo saltaban a la semana siguiente. Ahora hoy siempre es
  // hoy: viernes y sábado son de su propia semana; solo el domingo (no hay envíos) salta al lunes.
  test('viernes y sábado → semana que los contiene (hoy siempre es hoy)', () => {
    for (const d of ['20261204','20261205']) expect(planningWeek(d).weekKey).toBe('2026-11-30');
    expect(planningWeek('20261204').days).toContain('20261204');
    expect(planningWeek('20261205').days).toContain('20261205');
  });
  test('domingo → semana del lunes siguiente; lunes → su semana', () => {
    expect(planningWeek('20261206').weekKey).toBe('2026-12-07');
    expect(planningWeek('20261207').weekKey).toBe('2026-12-07');
  });
  test('planningToday: el día real; solo el domingo pasa al lunes', () => {
    expect(planningToday('20261204')).toBe('20261204');
    expect(planningToday('20261205')).toBe('20261205');
    expect(planningToday('20261206')).toBe('20261207');
    expect(planningToday('20261207')).toBe('20261207');
  });
  test('nextShippingDay: viernes → sábado, sábado → lunes, domingo → martes', () => {
    expect(nextShippingDay('20261203')).toBe('20261204');
    expect(nextShippingDay('20261204')).toBe('20261205');
    expect(nextShippingDay('20261205')).toBe('20261207');
    expect(nextShippingDay('20261206')).toBe('20261208');
    expect(nextShippingDay('20261207')).toBe('20261208');
  });
  test('el domingo se suma al lunes y se agrupa por parte+destino', () => {
    const r = foldWeekDemand({ '20261206': [o('A','Silao',100)], '20261207': [o('A','Silao',50)], '20261213': [o('A','Silao',9)] }, planningWeek('20261207').days);
    expect(r['20261207']).toEqual([o('A','Silao',150)]);
    expect(Object.values(r).flat().reduce((s, x) => s + x.pieces, 0)).toBe(150);
  });
});

describe('Domingo opcional en la semana', () => {
  const SUN = '20261206';
  const WEEK7 = [...planningWeek('20261202').days, SUN];

  test('weekWithSunday agrega el domingo (lunes + 6) una sola vez', async () => {
    const { weekWithSunday } = await import('@domain/weekly/WeekCalendar');
    expect(weekWithSunday(planningWeek('20261202').days)).toEqual(WEEK7);
    expect(weekWithSunday(WEEK7)).toEqual(WEEK7);
  });

  test('con domingo en la semana, su demanda se queda en el domingo y no se pasa al lunes siguiente', () => {
    const folded = foldWeekDemand({ [SUN]: [o('P1', 'GM SILAO', 100)], '20261207': [o('P1', 'GM SILAO', 50)] }, WEEK7);
    expect(folded[SUN]!.map((x) => x.pieces)).toEqual([100]);
    // la semana siguiente: su lunes ya no recibe el domingo anterior si ese domingo se planeó
    const next = planningWeek('20261207').days;
    expect(foldWeekDemand({ [SUN]: [o('P1', 'GM SILAO', 100)], '20261207': [o('P1', 'GM SILAO', 50)] }, next, { foldPrevSunday: false })['20261207']!.map((x) => x.pieces)).toEqual([50]);
  });

  test('sin domingo en la semana todo sigue igual: el domingo anterior se suma al lunes', () => {
    const next = planningWeek('20261207').days;
    const folded = foldWeekDemand({ [SUN]: [o('P1', 'GM SILAO', 100)], '20261207': [o('P1', 'GM SILAO', 50)] }, next);
    expect(folded['20261207']!.map((x) => x.pieces)).toEqual([150]);
  });
});

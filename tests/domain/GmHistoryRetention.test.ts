import { describe, expect, it } from 'vitest';
import { datesToKeep, shiftMonth } from '@domain/shipping/GmHistoryRetention';
import { buildMonthlySheets, monthlyFileName } from '@domain/shipping/GmMonthlyPlanSheets';

const opts = (archived: string[] = [], hardLimit = 120) => ({
  currentMonth: '2026-12',
  keepMonths: 2,
  hardLimit,
  archivedMonths: new Set(archived),
});

describe('retención del historial GM', () => {
  it('shiftMonth cruza el año', () => {
    expect(shiftMonth('2026-12', -1)).toBe('2026-11');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-01', -2)).toBe('2025-11');
  });

  it('conserva todos los días del mes en curso (31 días, sin tope de 14)', () => {
    const days = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
    expect(datesToKeep(days, opts())).toHaveLength(31);
  });

  it('un mes viejo sin respaldo se conserva; con respaldo se borra salvo su último plan', () => {
    const dates = ['2026-09-29', '2026-09-30', '2026-11-30', '2026-12-01'];
    expect(datesToKeep(dates, opts())).toEqual(dates);
    expect(datesToKeep(dates, opts(['2026-09']))).toEqual(['2026-09-30', '2026-11-30', '2026-12-01']);
  });

  it('siempre queda el último plan de cada mes respaldado (continuidad de consecutivos)', () => {
    expect(datesToKeep(['2026-08-30', '2026-08-31'], opts(['2026-08']))).toEqual(['2026-08-31']);
  });

  it('el tope de seguridad se queda con las fechas más nuevas', () => {
    const dates = Array.from({ length: 10 }, (_, i) => `2026-05-${String(i + 10)}`);
    expect(datesToKeep(dates, opts([], 4))).toEqual(dates.slice(-4));
  });
});

describe('hojas del Excel mensual', () => {
  const row = (sn: number) => ({
    sn,
    customer: 'GMM' as const,
    easCustomerCode: 'PT000118' as const,
    easCode: 'E1',
    partCode: 'P1',
    lizhongCode: 'L1',
    pieces: 100,
    deliveryDate: '2026-11-03',
    trailerQty: 1 as const,
    gmDestination: 'GM',
    invoiceNo: 'GMS1',
    truckGroupKey: 'k',
  });

  it('una hoja por día con filas, en orden, nombrada con la fecha', () => {
    const sheets = buildMonthlySheets([
      { date: '2026-11-05', rows: [row(1), row(2)] },
      { date: '2026-11-03', rows: [row(1)] },
      { date: '2026-11-04', rows: [] },
    ]);
    expect(sheets.map((s) => s.name)).toEqual(['2026-11-03', '2026-11-05']);
    expect(sheets[1]!.cells).toHaveLength(3); // encabezado + 2 filas
    expect(sheets[0]!.cells[1]![4]).toBe('P1');
  });

  it('nombre de archivo', () => {
    expect(monthlyFileName('2026-11')).toBe('planes_diarios_2026-11.xlsx');
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import {
  getEndCounters,
  getPreviousSavedGmPlan,
  getSavedGmPlan,
  resolveStartCounters,
  saveDownloadedGmPlan,
  setManualStartCounters,
} from '@infrastructure/storage/GmPlanHistoryRepository';
import type { GmInvoiceCounters } from '@infrastructure/edi/GmDailyPlanExporter';

const c = (GMS: number, GMP: number, GMM: number, GMU = 1): GmInvoiceCounters => ({
  GMS,
  GMP,
  GMM,
  GMU,
});

/** Simula una descarga que usa `used` consecutivos por prefijo */
function download(date: string, used: GmInvoiceCounters) {
  const { counters: start } = resolveStartCounters(date);
  const next = {
    GMS: start.GMS + used.GMS,
    GMP: start.GMP + used.GMP,
    GMM: start.GMM + used.GMM,
    GMU: start.GMU + used.GMU,
  };
  return saveDownloadedGmPlan(date, start, next, []);
}

describe('GmPlanHistoryRepository — seguimiento de consecutivos', () => {
  beforeEach(() => window.localStorage.clear());

  it('sin historial arranca en 1', () => {
    expect(resolveStartCounters('2026-11-27')).toEqual({ counters: c(1, 1, 1, 1), source: 'default' });
  });

  it('ayer 23/32/35 → hoy 24/33/36 → mañana 25/34/37', () => {
    setManualStartCounters('2026-11-26', c(23, 32, 35));
    download('2026-11-26', c(1, 1, 1, 0));

    const today = resolveStartCounters('2026-11-27');
    expect(today.source).toBe('previous-day');
    expect(today.counters).toEqual(c(24, 33, 36));

    download('2026-11-27', c(1, 1, 1, 0));
    expect(resolveStartCounters('2026-11-28').counters).toEqual(c(25, 34, 37));
  });

  it('descargar varias veces el plan de hoy no cambia sus consecutivos', () => {
    setManualStartCounters('2026-11-26', c(23, 32, 35));
    download('2026-11-26', c(1, 1, 1, 0));

    download('2026-11-27', c(1, 1, 1, 0));
    download('2026-11-27', c(2, 1, 1, 0)); // re-descarga con un camión más de Silao
    download('2026-11-27', c(2, 1, 1, 0));

    const saved = getSavedGmPlan('2026-11-27')!;
    expect(saved.startCounters).toEqual(c(24, 33, 36));
    expect(saved.downloads).toBe(3);
    // el último descargado es el que manda para mañana
    expect(getEndCounters(saved)).toEqual(c(26, 34, 37));
    expect(resolveStartCounters('2026-11-28').counters).toEqual(c(26, 34, 37));
  });

  it('solo cambian si se editan a mano, y lo de mañana se recalcula', () => {
    setManualStartCounters('2026-11-26', c(23, 32, 35));
    download('2026-11-26', c(1, 1, 1, 0));
    download('2026-11-27', c(1, 1, 1, 0));

    const edited = setManualStartCounters('2026-11-27', c(30, 33, 36));
    expect(edited.manual).toBe(true);
    expect(edited.pendingRegenerate).toBe(true);
    expect(resolveStartCounters('2026-11-27')).toEqual({ counters: c(30, 33, 36), source: 'manual' });
    expect(resolveStartCounters('2026-11-28').counters).toEqual(c(31, 34, 37));

    download('2026-11-27', c(1, 1, 1, 0));
    expect(getSavedGmPlan('2026-11-27')!.pendingRegenerate).toBe(false);
  });

  it('un prefijo sin camiones ese día no avanza', () => {
    setManualStartCounters('2026-11-26', c(23, 32, 35, 10));
    download('2026-11-26', c(1, 0, 2, 0));
    expect(resolveStartCounters('2026-11-27').counters).toEqual(c(24, 32, 37, 10));
  });

  it('el día anterior es el último plan guardado (ej. viernes → lunes)', () => {
    setManualStartCounters('2026-11-27', c(5, 5, 5));
    download('2026-11-27', c(1, 1, 1, 0));
    expect(getPreviousSavedGmPlan('2026-11-30')?.date).toBe('2026-11-27');
    expect(resolveStartCounters('2026-11-30').counters).toEqual(c(6, 6, 6));
  });
});

/**
 * Ronda 7 — la fecha por omisión del Plan del día es la de hoy en hora local (Monterrey), no la UTC:
 * el viernes 4 dic a las 8 pm ya es 5 dic en UTC y antes el tablero arrancaba en el sábado.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Ronda 7: fecha local del Plan del día', () => {
  const prevTz = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = prevTz;
    if (prevTz === undefined) delete process.env.TZ;
  });

  it('viernes 4 dic 20:00 en Monterrey → date = 2026-12-04', async () => {
    process.env.TZ = 'America/Monterrey';
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-12-05T02:00:00Z')); // vie 4 dic 20:00 en Monterrey
    expect(new Date().getDate()).toBe(4);
    localStorage.clear();
    vi.resetModules();
    const m = await import('@presentation/stores/usePlanStore');
    expect(m.usePlanStore.getState().date).toBe('2026-12-04');
  });
});

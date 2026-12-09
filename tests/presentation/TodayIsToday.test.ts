/**
 * Ronda 7 — hoy siempre es hoy.
 *
 * El "hoy" del planeador semanal es el día real (viernes y sábado incluidos); la semana LUN–SÁB
 * que se abre es la que contiene a hoy. Solo el domingo (no hay envíos) salta al lunes siguiente.
 * "Mañana" es el siguiente día de envío: viernes → sábado, sábado → lunes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelAllWriters } from '@infrastructure/index';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import {
  planViewDay,
  todayViewDay,
  tomorrowViewDay,
  useWeeklyPlanStore,
} from '@presentation/stores/useWeeklyPlanStore';

const FRI = '20261204';
const SAT = '20261205';
const SUN = '20261206';
const MON7 = '20261207';
const TUE8 = '20261208';
const FRI11 = '20261211';

const initialWeekly = useWeeklyPlanStore.getState();
const st = () => useWeeklyPlanStore.getState();

// Los guardados con retraso de un test no deben escribir sobre el localStorage del siguiente
// (causaba un fallo intermitente bajo carga): se cancelan aquí y, en los tests con módulos
// recargados, se simulan los temporizadores.
beforeEach(() => {
  cancelAllWriters(); // escritores pendientes de tests anteriores (misma instancia que los stores importados arriba)
  localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

describe('Ronda 7: el planeador abre la semana de hoy', () => {
  it('viernes 4 dic: semana del 30 nov, Hoy = viernes 4, Mañana = sábado 5', () => {
    st().init(FRI);
    expect(st().today).toBe(FRI);
    expect(st().plan.weekKey).toBe('2026-11-30');
    expect(st().weekOffset).toBe(0);
    expect(todayViewDay(st())).toBe(FRI);
    expect(tomorrowViewDay(st())).toBe(SAT);
    // Días sin elegir día: hoy
    expect(planViewDay({ ...st(), planDay: null })).toBe(FRI);
  });

  it('sábado 5 dic: semana del 30 nov, Hoy = sábado; Mañana (lunes 7) abre la semana siguiente', () => {
    st().init(SAT);
    expect(st().plan.weekKey).toBe('2026-11-30');
    expect(todayViewDay(st())).toBe(SAT);
    // El lunes no está en la semana abierta
    expect(tomorrowViewDay(st())).toBeNull();
    st().setView('tomorrow');
    expect(st().view).toBe('tomorrow');
    expect(st().plan.weekKey).toBe('2026-12-07');
    expect(st().weekOffset).toBe(1);
    expect(tomorrowViewDay(st())).toBe(MON7);
    // Volver a Hoy regresa a la semana de hoy
    st().setView('today');
    expect(st().plan.weekKey).toBe('2026-11-30');
    expect(st().weekOffset).toBe(0);
    expect(todayViewDay(st())).toBe(SAT);
  });

  it('domingo 6 dic: no hay envíos, salta a la semana del lunes 7 (Hoy = lunes, Mañana = martes)', () => {
    st().init(SUN);
    expect(st().today).toBe(SUN);
    expect(st().plan.weekKey).toBe('2026-12-07');
    expect(todayViewDay(st())).toBe(MON7);
    expect(tomorrowViewDay(st())).toBe(TUE8);
  });

  it('lunes 7 dic: su semana', () => {
    st().init(MON7);
    expect(st().plan.weekKey).toBe('2026-12-07');
    expect(todayViewDay(st())).toBe(MON7);
    expect(tomorrowViewDay(st())).toBe(TUE8);
  });

  it('viernes: se puede ir a la semana siguiente a mano; se respeta al volver a entrar (misma sesión)', () => {
    st().init(FRI);
    st().goToWeek(1);
    expect(st().weekOffset).toBe(1);
    expect(st().plan.weekKey).toBe('2026-12-07');
    // Una semana vacía no se guarda hasta que se edite (nada cambia solo)
    expect(localStorage.getItem('tlp.weeklyPlan.2026-12-07')).toBeNull();
    // Volver a abrir la pantalla (init del mismo día) no lo regresa a la fuerza
    st().init(FRI);
    expect(st().plan.weekKey).toBe('2026-12-07');
    expect(st().weekOffset).toBe(1);
    st().goToWeek(0);
    expect(st().plan.weekKey).toBe('2026-11-30');
  });

  it('si cambia el día (p. ej. pasó la medianoche) vuelve a la semana de hoy', () => {
    st().init(FRI);
    st().goToWeek(1);
    st().init('20261209');
    expect(st().weekOffset).toBe(0);
    expect(st().plan.weekKey).toBe('2026-12-07');
  });
});

describe('Ronda 7: lo guardado de sesiones anteriores no lo manda a otra semana', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const writeUi = (data: Record<string, unknown>) =>
    localStorage.setItem('tlp.weeklyUi', JSON.stringify({ version: 1, data }));

  it('weekKey guardado viejo (semana del 7 dic) se ignora: abre la semana de hoy, sin día elegido de otra semana', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0, 0)); // viernes 4 dic 2026
    vi.resetModules();
    localStorage.clear();
    const snapshot = { version: 1, weekKey: '2026-12-07', days: [MON7], trucks: [], moves: [] };
    writeUi({
      weekKey: '2026-12-07',
      view: 'days',
      selectedDay: FRI11,
      planDay: FRI11,
      history: [snapshot],
      future: [],
    });
    const m = await import('@presentation/stores/useWeeklyPlanStore');
    m.useWeeklyPlanStore.getState().init();
    const s = m.useWeeklyPlanStore.getState();
    expect(s.today).toBe(FRI);
    expect(s.plan.weekKey).toBe('2026-11-30');
    expect(s.weekOffset).toBe(0);
    expect(s.selectedDay).toBeNull();
    expect(s.planDay).toBeNull();
    expect(m.planViewDay(s)).toBe(FRI);
    expect(s.history).toEqual([]);
    // La vista sí se conserva
    expect(s.view).toBe('days');
  });

  it('el día elegido guardado se restaura si es de la semana de hoy', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0, 0)); // viernes 4 dic 2026
    vi.resetModules();
    localStorage.clear();
    writeUi({ weekKey: '2026-11-30', view: 'days', selectedDay: '20261202', planDay: '20261203', history: [], future: [] });
    const m = await import('@presentation/stores/useWeeklyPlanStore');
    m.useWeeklyPlanStore.getState().init();
    const s = m.useWeeklyPlanStore.getState();
    expect(s.plan.weekKey).toBe('2026-11-30');
    expect(s.selectedDay).toBe('20261202');
    expect(m.planViewDay(s)).toBe('20261203');
  });
});

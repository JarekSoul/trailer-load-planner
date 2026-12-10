/**
 * Domingo opcional en el planeador semanal: "Agregar domingo" suma un 7.º día a la semana;
 * su demanda se queda en el domingo y la semana siguiente ya no la cuenta en su lunes.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cancelAllWriters, loadWeeklyPlan } from '@infrastructure/index';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';

const WED = '20261202';
const SUN = '20261206';
const MON7 = '20261207';
const initialWeekly = useWeeklyPlanStore.getState();
const st = () => useWeeklyPlanStore.getState();
const order = (pieces: number) => ({ partCode: 'P1', destinationName: 'GM SILAO', destinationId: 'gm-silao', pieces });
const piecesOn = (day: string) => st().items.filter((i) => i.dueDay === day).reduce((s, i) => s + i.pieces, 0);

beforeEach(() => {
  cancelAllWriters();
  localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: { [SUN]: [order(100)], [MON7]: [order(50)] } });
  useWeeklyPlanStore.setState(initialWeekly, true);
  st().init(WED);
});

describe('Domingo opcional del planeador', () => {
  it('por omisión la semana es LUN–SÁB y el domingo se suma al lunes siguiente (como siempre)', () => {
    expect(st().plan.days).toHaveLength(6);
    st().goToWeek(1);
    expect(piecesOn(MON7)).toBe(150);
  });

  it('Agregar domingo: 7 días, queda guardado, y la demanda del domingo se queda en el domingo', () => {
    st().addSunday();
    expect(st().plan.days).toHaveLength(7);
    expect(st().plan.days[6]).toBe(SUN);
    expect(loadWeeklyPlan('2026-11-30')!.days).toHaveLength(7);
    expect(piecesOn(SUN)).toBe(100);
    st().goToWeek(1);
    expect(piecesOn(MON7)).toBe(50); // el domingo ya no se cuenta dos veces
    st().goToWeek(0);
    expect(st().plan.days).toHaveLength(7);
  });

  it('Quitar domingo: regresa la demanda al lunes siguiente; con camiones en domingo no se deja', () => {
    st().addSunday();
    st().removeSunday();
    expect(st().plan.days).toHaveLength(6);
    st().goToWeek(1);
    expect(piecesOn(MON7)).toBe(150);
    st().goToWeek(0);
    st().addSunday();
    st().setTruckCount(SUN, 'SILAO', 1);
    st().removeSunday();
    expect(st().plan.days).toHaveLength(7);
    expect(st().lastMessage).toMatch(/camiones/);
  });

  it('Agregar domingo se puede deshacer', () => {
    st().addSunday();
    st().undo();
    expect(st().plan.days).toHaveLength(6);
  });

  it('deshacer y rehacer agregar domingo también recalculan la demanda de la semana', () => {
    st().addSunday();
    expect(piecesOn(SUN)).toBe(100);
    st().undo();
    expect(st().plan.days).toHaveLength(6);
    expect(piecesOn(SUN)).toBe(0);
    st().redo();
    expect(st().plan.days).toHaveLength(7);
    expect(piecesOn(SUN)).toBe(100);
  });

  it('no deja agregar ni quitar el domingo si el lunes de la semana siguiente ya tiene camiones', () => {
    st().goToWeek(1);
    st().setTruckCount(MON7, 'SILAO', 1);
    st().goToWeek(0);
    st().addSunday();
    expect(st().plan.days).toHaveLength(6);
    expect(st().lastMessage).toMatch(/semana siguiente/);
  });
});

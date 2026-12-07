/**
 * Ronda 7 (UI) — hoy siempre es hoy: el viernes 4 dic el planeador abre la semana del 30 nov y el
 * Plan del día toma y genera el plan del 4 (nunca el del viernes 11).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';
import { saveGmCodeList } from '@infrastructure/edi/GmCodeListAdapter';
import { getSavedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { emptyPlan, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';
import { saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { App } from '../../src/App';

const FRI = '20261204';
const FRI_ISO = '2026-12-04';
const FRI11 = '20261211';
const o = (pieces: number) => ({ partCode: 'NP-1', destinationId: 'gm-silao', destinationName: 'GM SILAO', pieces });

const weekWith = (weekKey: string, days: string[], day: string, pieces: number): WeeklyPlan => ({
  ...emptyPlan(weekKey, days),
  trucks: [
    {
      id: `t-${day}`,
      day,
      routeKey: 'SILAO',
      trailerTypeId: '53FT_SECA',
      lines: [{ id: `l-${day}`, partCode: 'NP-1', gmDestination: 'GM SILAO', pieces, pallets: 5, pinned: false, extra: false }],
    },
  ],
});

const initialWeekly = useWeeklyPlanStore.getState();

describe('Ronda 7: viernes 4 dic', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0, 0)); // viernes 4 dic 2026
    window.localStorage.clear();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    saveGmCodeList([
      { easCode: 'EAS-1', partCode: 'NP-1', lizhongCode: 'LZ-1', destinationKey: 'GM SILAO', realDestination: 'SILAO' },
    ]);
    useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES, loaded: false });
    useWeeklyPlanStore.setState(initialWeekly, true);
    usePlanStore.setState({
      date: '2026-12-03',
      orders: [],
      ediTodayOrders: [o(100)],
      ediOriginalTodayOrders: [o(100)],
      ediTomorrowOrders: [],
      ediUpcomingDays: [
        { date: '20261205', includes: ['20261205'], orders: [] },
        { date: '20261207', includes: ['20261206', '20261207'], orders: [] },
      ],
      ediLoadedFor: FRI,
      ediDemandByDate: {},
      weeklySourceDay: '',
      plan: null,
    });
    // Camión del viernes 4 (250 pzs) y, en la semana siguiente, uno del viernes 11 (999 pzs)
    saveWeeklyPlan(weekWith('2026-11-30', ['20261130', '20261201', '20261202', '20261203', FRI, '20261205'], FRI, 250));
    saveWeeklyPlan(weekWith('2026-12-07', ['20261207', '20261208', '20261209', '20261210', FRI11, '20261212'], FRI11, 999));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('el planeador abre la semana del 30 nov y la vista Hoy es el viernes 4', async () => {
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(await screen.findByText('Semana del lun 30 nov')).toBeInTheDocument();
    expect(useWeeklyPlanStore.getState().plan.weekKey).toBe('2026-11-30');
    expect(screen.getByRole('button', { name: 'Descargar plan del VIE 4' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Descargar plan del VIE 11' })).not.toBeInTheDocument();
  });

  it('Plan del día: "Tomar del planeador" toma el viernes 4 y "Generar (Hoy)" descarga el 4, no el 11', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Planeador semanal' }));
    expect(await screen.findByText('Semana del lun 30 nov')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Plan del día' }));

    const take = await screen.findByRole('button', { name: /Tomar del planeador semanal/ });
    await user.click(take);
    expect(await screen.findByText('Tomado del planeador semanal')).toBeInTheDocument();
    expect(usePlanStore.getState().date).toBe(FRI_ISO);
    expect(usePlanStore.getState().weeklySourceDay).toBe(FRI_ISO);
    expect(usePlanStore.getState().orders.reduce((s, x) => s + x.pieces, 0)).toBe(250);

    await user.click(screen.getByRole('button', { name: /Generar Plan del Día \(Hoy\)/ }));
    await vi.waitFor(() => expect(getSavedGmPlan(FRI_ISO)).not.toBeNull());
    expect(getSavedGmPlan(FRI_ISO)!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(250);
    expect(getSavedGmPlan('2026-12-11')).toBeNull();
  });
});

describe('Ronda 7: sábado 5 dic', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 9, 0, 0)); // sábado 5 dic 2026
    window.localStorage.clear();
    useCatalogStore.setState({ trailerTypes: DEFAULT_TRAILER_TYPES });
    usePlanStore.setState({ ediDemandByDate: {} });
    useWeeklyPlanStore.setState(initialWeekly, true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pestaña Mañana abre el lunes 7 en la semana siguiente; Hoy regresa al sábado 5', async () => {
    const user = userEvent.setup();
    useWeeklyPlanStore.setState({ view: 'week' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(await screen.findByText('Semana del lun 30 nov')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Mañana' }));
    expect(await screen.findByText('Semana del lun 7 dic')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar plan del LUN 7' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Hoy' }));
    expect(await screen.findByText('Semana del lun 30 nov')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar plan del SÁB 5' })).toBeInTheDocument();
  });

  it('vista Mañana guardada al recargar el sábado: se queda en la semana de hoy y ofrece ir a mañana', async () => {
    const user = userEvent.setup();
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(await screen.findByText('Semana del lun 30 nov')).toBeInTheDocument();
    expect(screen.getByText(/Mañana \(LUN 7\) es de otra semana/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ir a mañana' }));
    expect(await screen.findByText('Semana del lun 7 dic')).toBeInTheDocument();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { saveGmCodeList } from '@infrastructure/edi/GmCodeListAdapter';
import { getSavedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { emptyPlan, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';
import { saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { App } from '../../src/App';

const TODAY_ISO = '2026-12-01';
const o = (pieces: number) => ({ partCode: 'NP-1', destinationId: 'gm-silao', destinationName: 'GM SILAO', pieces });

/** Planeador con un camión a Silao hoy (martes 1 dic) con 250 piezas. */
const weeklyWithToday = (): WeeklyPlan => ({
  ...emptyPlan('2026-11-30', ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205']),
  trucks: [
    {
      id: 't1',
      day: '20261201',
      routeKey: 'SILAO',
      trailerTypeId: '53FT_SECA',
      lines: [{ id: 'l1', partCode: 'NP-1', gmDestination: 'GM SILAO', pieces: 250, pallets: 5, pinned: false, extra: false }],
    },
  ],
});

describe('Plan del día "Hoy" con camiones del planeador semanal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0)); // martes 1 dic 2026
    window.localStorage.clear();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    saveGmCodeList([
      { easCode: 'EAS-1', partCode: 'NP-1', lizhongCode: 'LZ-1', destinationKey: 'GM SILAO', realDestination: 'SILAO' },
    ]);
    useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES, loaded: false });
    usePlanStore.setState({
      ediTodayOrders: [o(100)],
      ediOriginalTodayOrders: [o(100)],
      ediTomorrowOrders: [],
      ediUpcomingDays: [{ date: '20261202', includes: ['20261202'], orders: [] }],
      ediLoadedFor: '20261201',
      weeklySourceDay: '',
      plan: null,
    });
    saveWeeklyPlan(weeklyWithToday());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('tablero sin trabajo de hoy: NO se carga solo; con "Tomar del planeador" queda y "Generar (Hoy)" descarga sus camiones', async () => {
    usePlanStore.setState({ date: '2026-11-30', orders: [] });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));

    // Nada cambia solo: el tablero sigue igual hasta que Jarek lo pide
    const take = await screen.findByRole('button', { name: /Tomar del planeador semanal/ });
    expect(screen.queryByText('Tomado del planeador semanal')).not.toBeInTheDocument();
    expect(usePlanStore.getState().date).toBe('2026-11-30');
    expect(usePlanStore.getState().orders).toEqual([]);

    await user.click(take);
    expect(await screen.findByText('Tomado del planeador semanal')).toBeInTheDocument();
    expect(usePlanStore.getState().date).toBe(TODAY_ISO);
    expect(usePlanStore.getState().orders.reduce((s, x) => s + x.pieces, 0)).toBe(250);

    await user.click(screen.getByRole('button', { name: /Generar Plan del Día \(Hoy\)/ }));
    await vi.waitFor(() => expect(getSavedGmPlan(TODAY_ISO)).not.toBeNull());
    expect(getSavedGmPlan(TODAY_ISO)!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(250);
  });

  it('no pisa el tablero de hoy con trabajo propio: ofrece el botón; al generar Hoy descarga el tablero', async () => {
    usePlanStore.setState({
      date: TODAY_ISO,
      orders: [{ date: TODAY_ISO, partCode: 'NP-1', pieces: 100, destinationId: 'gm-silao' }],
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));

    expect(await screen.findByRole('button', { name: /Tomar del planeador semanal/ })).toBeInTheDocument();
    expect(screen.queryByText('Tomado del planeador semanal')).not.toBeInTheDocument();
    expect(usePlanStore.getState().orders).toEqual([
      { date: TODAY_ISO, partCode: 'NP-1', pieces: 100, destinationId: 'gm-silao' },
    ]);

    await user.click(screen.getByRole('button', { name: /Generar Plan del Día \(Hoy\)/ }));
    await vi.waitFor(() => expect(getSavedGmPlan(TODAY_ISO)).not.toBeNull());
    expect(getSavedGmPlan(TODAY_ISO)!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(100);
    expect(usePlanStore.getState().orders.reduce((s, x) => s + x.pieces, 0)).toBe(100);
    expect(usePlanStore.getState().weeklySourceDay).not.toBe(TODAY_ISO);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { saveGmCodeList } from '@infrastructure/edi/GmCodeListAdapter';
import { getSavedGmPlan, saveDownloadedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { emptyPlan, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';
import { saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { App } from '../../src/App';

const o = (pieces: number) => ({
  partCode: 'NP-1',
  destinationId: 'gm-silao',
  destinationName: 'GM SILAO',
  pieces,
});

describe('Plan del día en viernes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 0)); // viernes 27 nov 2026
    window.localStorage.clear();
    useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES, loaded: false });
    usePlanStore.setState({
      date: '2026-11-27',
      orders: [{ date: '2026-11-27', partCode: 'NP-1', pieces: 100, destinationId: 'gm-silao' }],
      ediTodayOrders: [o(100)],
      ediOriginalTodayOrders: [o(100)],
      ediTomorrowOrders: [o(10)],
      ediUpcomingDays: [
        { date: '20261128', includes: ['20261128'], orders: [o(10)] },
        { date: '20261130', includes: ['20261129', '20261130'], orders: [o(320)] },
      ],
      ediLoadedFor: '20261127',
      weeklySourceDay: '',
      plan: null,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ofrece sábado y lunes; el lunes espera al sábado salvo que no se embarque', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));

    const sat = await screen.findByRole('button', { name: /Adelantar Plan sáb.*28/i });
    const mon = screen.getByRole('button', { name: /Adelantar Plan lun.*30/i });
    expect(sat).toBeEnabled();
    expect(sat).toHaveTextContent('(10 pzs)');
    expect(mon).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /No se embarca/ }));
    expect(mon).toBeEnabled();
    // lo del sábado pasa al lunes
    expect(mon).toHaveTextContent('(330 pzs)');
    expect(screen.getByLabelText('Sábado GMS')).toBeInTheDocument();
    expect(screen.getByLabelText('Lunes GMS')).toBeInTheDocument();
  });

  const mondayWeekly = (): WeeklyPlan => ({
    ...emptyPlan('2026-11-30', ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205']),
    trucks: [
      {
        id: 't1',
        day: '20261130',
        routeKey: 'SILAO',
        trailerTypeId: '53FT_SECA',
        lines: [{ id: 'l1', partCode: 'NP-1', gmDestination: 'GM SILAO', pieces: 250, pallets: 5, pinned: false, extra: false }],
      },
    ],
  });
  const counters = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };

  it('con plan semanal para el lunes y lo de hoy ya descargado: no se carga solo; al pedirlo lo toma y el sábado no lo bloquea', async () => {
    saveWeeklyPlan(mondayWeekly());
    saveDownloadedGmPlan('2026-11-27', counters, counters, []);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));

    const take = await screen.findByRole('button', { name: /Tomar del planeador semanal/ });
    expect(screen.queryByText('Tomado del planeador semanal')).not.toBeInTheDocument();
    expect(usePlanStore.getState().date).toBe('2026-11-27');
    await user.click(take);
    expect(await screen.findByText('Tomado del planeador semanal')).toBeInTheDocument();
    const mon = screen.getByRole('button', { name: /Adelantar Plan lun.*30/i });
    expect(mon).toBeEnabled();
    expect(mon).toHaveTextContent('(250 pzs)');
    expect(usePlanStore.getState().date).toBe('2026-11-30');
    expect(usePlanStore.getState().truckCount).toBe(1);
  });

  it('no pisa el tablero de hoy sin descargar: solo ofrece el botón', async () => {
    saveWeeklyPlan(mondayWeekly());
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));

    expect(await screen.findByRole('button', { name: /Tomar del planeador semanal/ })).toBeInTheDocument();
    expect(screen.queryByText('Tomado del planeador semanal')).not.toBeInTheDocument();
    expect(usePlanStore.getState().date).toBe('2026-11-27');
    expect(usePlanStore.getState().orders).toEqual([
      { date: '2026-11-27', partCode: 'NP-1', pieces: 100, destinationId: 'gm-silao' },
    ]);
    // El lunes viene del planeador: no lo bloquea el sábado
    expect(screen.getByRole('button', { name: /Adelantar Plan lun.*30/i })).toBeEnabled();
  });

  it('"Hoy" con el tablero en otro día usa el EDI de hoy, no el tablero', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    saveGmCodeList([
      { easCode: 'EAS-1', partCode: 'NP-1', lizhongCode: 'LZ-1', destinationKey: 'GM SILAO', realDestination: 'SILAO' },
    ]);
    usePlanStore.setState({
      date: '2026-11-30',
      orders: [{ date: '2026-11-30', partCode: 'NP-1', pieces: 999, destinationId: 'gm-silao' }],
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));
    await user.click(await screen.findByRole('button', { name: /Generar Plan del Día \(Hoy\)/ }));

    await vi.waitFor(() => expect(getSavedGmPlan('2026-11-27')).not.toBeNull());
    const rows = getSavedGmPlan('2026-11-27')!.rows;
    expect(rows.reduce((acc, r) => acc + r.pieces, 0)).toBe(100);
  });
});

/**
 * Ronda 4 · Fase B en pantalla: tablero ligado. Ronda 4c: descargar no bloquea; solo deja la
 * etiqueta "Descargado …" y, si el día cambia después, el aviso para volver a descargar.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { saveGmCodeList } from '@infrastructure/edi/GmCodeListAdapter';
import { getSavedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { emptyPlan, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';
import { saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { App } from '../../src/App';

const TODAY = '20261201';
const TODAY_ISO = '2026-12-01';

const weeklyWithToday = (): WeeklyPlan => ({
  ...emptyPlan('2026-11-30', ['20261130', TODAY, '20261202', '20261203', '20261204', '20261205']),
  trucks: [
    {
      id: 't1',
      day: TODAY,
      routeKey: 'SILAO',
      trailerTypeId: '53FT_SECA',
      lines: [{ id: 'l1', partCode: 'NP-1', gmDestination: 'GM SILAO', pieces: 250, pallets: 5, pinned: false, extra: false }],
    },
  ],
});

describe('Plan del día ligado al planeador semanal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0)); // martes 1 dic 2026
    window.localStorage.clear();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    saveGmCodeList([
      { easCode: 'EAS-1', partCode: 'NP-1', lizhongCode: 'LZ-1', destinationKey: 'GM SILAO', realDestination: 'SILAO' },
    ]);
    useCatalogStore.setState({
      parts: [
        {
          code: 'NP-1',
          description: 'NP-1',
          color: '#2563eb',
          fillRule: { palletsPerFullTrailer: 26, piecesPerFullTrailer: 1300, stackable: false },
        },
      ],
      destinations: [{ id: 'gm-silao', name: 'GM SILAO', unloadOrder: 1 }],
      trailerTypes: DEFAULT_TRAILER_TYPES,
      loaded: false,
    });
    usePlanStore.setState({
      date: TODAY_ISO,
      orders: [],
      ediTodayOrders: [],
      ediOriginalTodayOrders: [],
      ediTomorrowOrders: [],
      ediUpcomingDays: [],
      ediDemandByDate: {},
      weeklySourceDay: '',
      plan: null,
      history: [],
      future: [],
    });
    saveWeeklyPlan(weeklyWithToday());
    useWeeklyPlanStore.setState({ initialized: false, history: [], future: [] });
    useWeeklyPlanStore.getState().init(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('muestra que está sincronizado; descargar deja "Descargado" (sin bloquear) y volver a descargar actualiza los documentos de ese día', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));
    await user.click(await screen.findByRole('button', { name: /Tomar del planeador semanal/ }));
    expect(await screen.findByText(/Sincronizado: lo que cambies aquí o en el planeador se ve en los dos/)).toBeInTheDocument();
    expect(usePlanStore.getState().plan!.trailers[0]!.weeklyTruckId).toBe('t1');

    await user.click(screen.getByRole('button', { name: /Generar Plan del Día \(Hoy\)/ }));
    await vi.waitFor(() => expect(getSavedGmPlan(TODAY_ISO)).not.toBeNull());
    // Mismos datos que el planeador, guardados bajo la fecha de HOY (documentos de hoy).
    expect(getSavedGmPlan(TODAY_ISO)!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(250);
    expect(getSavedGmPlan('2026-12-02')).toBeNull();
    // El planeador solo registra la descarga; nada se bloquea.
    expect(useWeeklyPlanStore.getState().downloaded.has(TODAY)).toBe(true);
    const status = await screen.findByTestId('board-download-status');
    expect(within(status).getByText(/^Descargado /)).toBeInTheDocument();
    expect(within(status).queryByText(/Cambió después de descargar/)).not.toBeInTheDocument();
    expect(screen.queryByText(/solo lectura/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Acomodar en automático/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Reacomodar/ })).toBeEnabled();
    expect(screen.getByLabelText('¿Cuántos camiones hay hoy?')).toBeEnabled();

    // Cambia algo de hoy en el planeador (se refleja en el tablero) → aviso para volver a descargar.
    act(() => {
      const r = useWeeklyPlanStore
        .getState()
        .move({ kind: 'line', truckId: 't1', lineId: 'l1', pallets: 2, pieces: 100 }, { kind: 'pending', day: '20261202' });
      expect(r.ok).toBe(true);
    });
    expect(
      await within(screen.getByTestId('board-download-status')).findByText(
        'Cambió después de descargar: vuelve a descargar para actualizar los documentos',
      ),
    ).toBeInTheDocument();

    // Volver a descargar hoy sobrescribe los documentos de HOY con el plan nuevo.
    await user.click(screen.getByRole('button', { name: /Generar Plan del Día \(Hoy\)/ }));
    await vi.waitFor(() => expect(getSavedGmPlan(TODAY_ISO)!.downloads).toBe(2));
    expect(getSavedGmPlan(TODAY_ISO)!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(150);
    expect(getSavedGmPlan('2026-12-02')).toBeNull();
    await vi.waitFor(() =>
      expect(within(screen.getByTestId('board-download-status')).queryByText(/Cambió después de descargar/)).not.toBeInTheDocument(),
    );
  });

  it('Plan del día: "Adelantar" mañana guarda los documentos de MAÑANA (no los de hoy) y "Regenerar" los actualiza', async () => {
    const TOMORROW = '20261202';
    const weekly = weeklyWithToday();
    weekly.trucks.push({
      id: 't2',
      day: TOMORROW,
      routeKey: 'SILAO',
      trailerTypeId: '53FT_SECA',
      lines: [{ id: 'l2', partCode: 'NP-1', gmDestination: 'GM SILAO', pieces: 300, pallets: 6, pinned: false, extra: false }],
    });
    saveWeeklyPlan(weekly);
    useWeeklyPlanStore.setState({ initialized: false, history: [], future: [] });
    useWeeklyPlanStore.getState().init(TODAY);

    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));
    await user.click(await screen.findByRole('button', { name: /Adelantar Plan/ }));
    await vi.waitFor(() => expect(getSavedGmPlan('2026-12-02')?.downloads).toBe(1));
    expect(getSavedGmPlan('2026-12-02')!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(300);
    expect(getSavedGmPlan(TODAY_ISO)).toBeNull();
    expect(useWeeklyPlanStore.getState().downloaded.has(TOMORROW)).toBe(true);

    // Mañana cambia en el planeador (sigue editable) y se regenera: solo cambian los documentos de mañana.
    act(() => {
      expect(
        useWeeklyPlanStore.getState().move({ kind: 'line', truckId: 't2', lineId: 'l2', pallets: 2, pieces: 100 }, { kind: 'pending', day: '20261203' }).ok,
      ).toBe(true);
    });
    await user.click(await screen.findByRole('button', { name: /Regenerar Plan/ }));
    await vi.waitFor(() => expect(getSavedGmPlan('2026-12-02')?.downloads).toBe(2));
    expect(getSavedGmPlan('2026-12-02')!.rows.reduce((s, r) => s + r.pieces, 0)).toBe(200);
    expect(getSavedGmPlan(TODAY_ISO)).toBeNull();
  });
});

/**
 * Ronda 4b en Plan del día: el trailer de un camión suelto (Springhill / Factory Zero) muestra
 * "N pallets enviados" en lugar de la barra / % y nunca marca sobrecupo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { saveGmCodeList } from '@infrastructure/edi/GmCodeListAdapter';
import { emptyPlan, type WeeklyPlan } from '@infrastructure/weekly/WeeklyPlanModel';
import { saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { App } from '../../src/App';

const TODAY = '20261201';
const TODAY_ISO = '2026-12-01';
const SP = '84000001';
const FZ = '84000002';

const weekly = (): WeeklyPlan => ({
  ...emptyPlan('2026-11-30', ['20261130', TODAY, '20261202', '20261203', '20261204', '20261205']),
  trucks: [
    {
      id: 't1',
      day: TODAY,
      routeKey: 'SPRINGHILL_FACTORY_ZERO',
      trailerTypeId: '53FT_SECA',
      lines: [
        { id: 'l1', partCode: SP, gmDestination: 'GM SPRINGHILL', pieces: 720, pallets: 40, pinned: false, extra: false },
        { id: 'l2', partCode: FZ, gmDestination: 'GM FACTORY ZERO', pieces: 480, pallets: 20, pinned: false, extra: false },
      ],
    },
  ],
});

const rule = { palletsPerFullTrailer: 26, piecesPerFullTrailer: 26 * 18, stackable: false };
const parts = () => [
  { code: SP, description: SP, color: '#2563eb', fillRule: rule },
  { code: FZ, description: FZ, color: '#16a34a', fillRule: { ...rule, piecesPerFullTrailer: 26 * 24 } },
];

describe('Plan del día: camión suelto', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0)); // martes 1 dic 2026
    window.localStorage.clear();
    saveGmCodeList([
      { easCode: 'EAS-1', partCode: SP, lizhongCode: 'LZ-1', destinationKey: 'GM SPRINGHILL', realDestination: 'SPRINGHILL' },
      { easCode: 'EAS-2', partCode: FZ, lizhongCode: 'LZ-2', destinationKey: 'GM FACTORY ZERO', realDestination: 'FACTORY ZERO' },
    ]);
    useCatalogStore.setState({
      parts: parts(),
      destinations: [
        { id: 'gm-springhill', name: 'GM SPRINGHILL', unloadOrder: 1 },
        { id: 'gm-factory-zero', name: 'GM FACTORY ZERO', unloadOrder: 2 },
      ],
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
    saveWeeklyPlan(weekly());
    useWeeklyPlanStore.setState({ initialized: false, history: [], future: [] });
    useWeeklyPlanStore.getState().init(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('60 tarimas en un trailer: "60 pallets enviados" con desglose, sin % ni sobrecupo', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));
    // La app carga su catálogo al arrancar: se agregan las dos partes (26 tarimas por trailer).
    useCatalogStore.setState({ parts: [...useCatalogStore.getState().parts, ...parts()] });
    await user.click(await screen.findByRole('button', { name: /Tomar del planeador semanal/ }));
    await screen.findByText(/Sincronizado: lo que cambies aquí o en el planeador se ve en los dos/);

    const board = usePlanStore.getState().plan!;
    expect(board.trailers).toHaveLength(1);
    expect(board.trailers[0]!).toMatchObject({ weeklyTruckId: 't1', looseLoad: true });
    expect(board.trailers[0]!.pallets).toHaveLength(60);
    expect(board.unassigned).toHaveLength(0);

    const sent = screen.getByTestId('pallets-sent');
    expect(sent).toHaveTextContent('60 pallets enviados');
    expect(sent).toHaveTextContent('GM FACTORY ZERO 20');
    expect(sent).toHaveTextContent('GM SPRINGHILL 40');
    const card = sent.parentElement!;
    expect(within(card).queryByText(/posiciones/)).not.toBeInTheDocument();
    expect(within(card).queryByText(/sobrecupo|excede|capacidad/i)).not.toBeInTheDocument();
  });
});

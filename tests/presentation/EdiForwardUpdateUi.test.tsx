/**
 * Ronda 6 (UI): tras subir el EDI de hoy, el planeador y el Plan del día muestran la demanda nueva;
 * lo acomodado que quedó sin demanda se ve como "sobra" (no se quita nada solo).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { emptyPlan, saveWeeklyPlan, type EdiOrder, type WeeklyPlan } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';
import { DailyPlanPage } from '@presentation/pages/DailyPlanPage';

const TUE = '20261201';
const WED = '20261202';
const THU = '20261203';
const RAMOS = 'GM RAMOS';
const RAMOS_PART = '84512345';
const SLP = 'GM SAN LUIS P';
const SLP_PART = '26456296';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const initialWeekly = useWeeklyPlanStore.getState();

/** Martes Jarek acomodó los 200 de Ramos del miércoles en un camión. */
const weekly = (): WeeklyPlan => ({
  ...emptyPlan('2026-11-30', ['20261130', TUE, WED, THU, '20261204', '20261205']),
  trucks: [
    {
      id: 'r1',
      day: WED,
      routeKey: 'RAMOS',
      trailerTypeId: '53FT_SECA',
      lines: [{ id: 'l1', partCode: RAMOS_PART, gmDestination: 'GM', pieces: 200, pallets: 9, pinned: false, extra: false }],
    },
  ],
});

const applyEdi = (today: string, demandByDate: Record<string, EdiOrder[]>) => {
  const iso = `${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6, 8)}`;
  const todays = demandByDate[today] ?? [];
  usePlanStore.getState().applyEdi({
    todayIso: iso,
    dailyOrders: [],
    todayOrders: todays,
    tomorrowOrders: [],
    originalTodayOrders: todays,
    upcomingDays: [],
    loadedFor: today,
    demandByDate,
    fileNames: ['edi.csv'],
    advancedPieces: 0,
  });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0)); // miércoles 2 dic 2026
  window.localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {}, plan: null, weeklySourceDay: '', orders: [] });
  useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES });
  useWeeklyPlanStore.setState(initialWeekly, true);
  saveWeeklyPlan(weekly());
  // EDI A (martes): Ramos 200 para el miércoles; EDI B (miércoles): ya no trae Ramos.
  applyEdi(TUE, { [TUE]: [o(SLP_PART, SLP, 300)], [WED]: [o(RAMOS_PART, RAMOS, 200), o(SLP_PART, SLP, 1400)] });
  applyEdi(WED, { [WED]: [o(SLP_PART, SLP, 1400)], [THU]: [o(SLP_PART, SLP, 700)] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Ronda 6 — la demanda nueva se ve en las pantallas', () => {
  it('planeador (Semana): Ramos del miércoles ya sin demanda y su camión queda como "Sobra 200 pzs"', () => {
    useWeeklyPlanStore.getState().init(WED);
    useWeeklyPlanStore.setState({ view: 'week' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const cell = within(screen.getByTestId(`cell-${WED}-RAMOS`));
    expect(cell.getByText('Sobra 200 pzs')).toBeInTheDocument();
    // El camión sigue ahí (nada cambia solo)
    expect(useWeeklyPlanStore.getState().plan.trucks.map((t) => t.id)).toEqual(['r1']);
  });

  it('Plan del día: EDI hoy con la demanda nueva y aviso de lo que sobra hoy', () => {
    render(<DailyPlanPage onNotify={vi.fn()} />);
    expect(usePlanStore.getState().ediTodayOrders).toEqual([o(SLP_PART, SLP, 1400)]);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Sobra hoy');
    expect(status).toHaveTextContent(`GM ${RAMOS_PART}: 200 pzs`);
  });
});

/**
 * Ronda 4b — camión suelto (Springhill / Factory Zero) en el Planeador semanal:
 * "N pallets enviados" en lugar de barra / %, sin Llenar ni sobrecupo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import type { EdiOrder } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

const MON = '20261130';
const WED = '20261202';
const SPRING = 'GM SPRINGHILL';
const FZ = 'GM FACTORY ZERO';
const ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SP_PART = '84000001';
const FZ_PART = '84000002';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const st = () => useWeeklyPlanStore.getState();
const initialWeekly = useWeeklyPlanStore.getState();

function setup(demand: Record<string, EdiOrder[]>, view: { view: 'today' | 'week'; selectedDay?: string }) {
  usePlanStore.setState({ ediDemandByDate: demand });
  st().init(MON);
  useWeeklyPlanStore.setState({ view: view.view, selectedDay: view.selectedDay ?? null });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0)); // lunes 30 nov 2026
  window.localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useCatalogStore.setState({ trailerTypes: DEFAULT_TRAILER_TYPES });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Camión suelto en el detalle del día', () => {
  // 720 pzs Springhill = 40 tar; 480 pzs Factory Zero = 20 tar → 60 tarimas (más que 26).
  const demand = { [MON]: [o(SP_PART, SPRING, 720), o(FZ_PART, FZ, 480), o(SLP_PART, SLP, 700)] };

  it('muestra "60 pallets enviados" con desglose por destino; sin %, sin sobrecupo y sin Llenar', () => {
    setup(demand, { view: 'today' });
    st().setTruckCount(MON, ROUTE, 1);
    st().setTruckCount(MON, SLP_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const card = screen.getByRole('region', { name: 'Camión 1 Springhill / Factory Zero' });
    expect(within(card).getByTestId('pallets-sent')).toHaveTextContent('60 pallets enviados');
    expect(within(card).getByTestId('pallets-sent')).toHaveTextContent('Factory Zero 20');
    expect(within(card).getByTestId('pallets-sent')).toHaveTextContent('Springhill 40');
    expect(within(card).queryByText(/%/)).not.toBeInTheDocument();
    expect(within(card).queryByText('Sobrecupo')).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Llenar' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Llenar a la mitad' })).not.toBeInTheDocument();
    expect(within(card).getByText('No se llena (carga suelta)')).toHaveAttribute(
      'title',
      'Springhill / Factory Zero normalmente no se llena: se cuenta el No. de pallets enviados',
    );
    // Quitar camión y tipo de remolque siguen.
    expect(within(card).getByRole('button', { name: /Quitar camión/ })).toBeInTheDocument();
    // Toda la carga del día cupo en el camión: sin pendiente.
    expect(within(screen.getByTestId(`pending-tray-${ROUTE}`)).getByText('Pendiente (0 tar)')).toBeInTheDocument();

    // Las demás rutas no cambian: % y Llenar.
    const slp = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    expect(within(slp).getByText('50 %')).toBeInTheDocument();
    expect(within(slp).getByRole('button', { name: 'Llenar' })).toBeInTheDocument();
    expect(within(slp).queryByTestId('pallets-sent')).not.toBeInTheDocument();
  });

  it('mover a un camión suelto: solo "Todas" + cantidad libre en piezas o tarimas, sin sobrecupo', async () => {
    const user = userEvent.setup();
    setup({ [WED]: [o(SP_PART, SPRING, 720), o(FZ_PART, FZ, 480)] }, { view: 'week', selectedDay: WED });
    st().setTruckCount(WED, ROUTE, 1);
    // Factory Zero se regresa a pendiente para volver a cargarlo a mano.
    const loaded = st().plan.trucks.find((t) => t.day === WED)!;
    const fzLine = loaded.lines.find((l) => l.partCode === FZ_PART)!;
    st().move({ kind: 'line', truckId: loaded.id, lineId: fzLine.id, pallets: fzLine.pallets }, { kind: 'pending', day: WED });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const tray = screen.getByTestId(`pending-tray-${ROUTE}`);
    await user.click(within(tray).getByRole('button', { name: `Mover ${FZ_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'MIÉ 2 · Camión 1' }));
    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${FZ_PART}` });
    expect(within(qty).queryByRole('button', { name: /Medio camión/ })).not.toBeInTheDocument();
    expect(within(qty).queryByRole('button', { name: /Camión completo/ })).not.toBeInTheDocument();
    expect(within(qty).getByRole('button', { name: 'Todas las piezas (480 pzs)' })).toBeInTheDocument();

    const tar = within(qty).getByRole('spinbutton', { name: `Tarimas de ${FZ_PART} a mover` });
    await user.clear(tar);
    await user.type(tar, '5');
    await user.click(within(qty).getByRole('button', { name: 'Mover tarimas' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); // sin aviso de sobrecupo
    const truck = st().plan.trucks.find((t) => t.day === WED && t.routeKey === ROUTE)!;
    expect(truck.lines.find((l) => l.partCode === FZ_PART)).toMatchObject({ pieces: 120, pallets: 5 });
    const card = screen.getByRole('region', { name: 'Camión 1 Springhill / Factory Zero' });
    expect(within(card).getByTestId('pallets-sent')).toHaveTextContent('45 pallets enviados');
  });
});

describe('Camión suelto en la semana', () => {
  it('la celda y los totales muestran pallets enviados; sin sobrecupo', () => {
    setup({ [MON]: [o(SP_PART, SPRING, 720), o(FZ_PART, FZ, 480)], [WED]: [o(SP_PART, SPRING, 18)] }, { view: 'week' });
    st().setTruckCount(MON, ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const cell = screen.getByTestId(`cell-${MON}-${ROUTE}`);
    expect(within(cell).getByTestId('pallets-sent')).toHaveTextContent('60 pallets enviados');
    expect(within(cell).queryByText('Sobrecupo')).not.toBeInTheDocument();

    const totals = screen.getByTestId('weekly-totals');
    const row = within(totals).getByText('Springhill / Factory Zero').closest('tr')!;
    expect(row).toHaveTextContent('60 pallets enviados');
    // MIÉ tiene 1 tarima pendiente y ningún camión → falta 1 (nunca por capacidad).
    expect(row).toHaveTextContent('Faltan 1 camión');
  });
});

/**
 * Ronda 5 (UI): todos los destinos en el planeador, "+ Agregar pieza", vista "Días" y
 * "✓ Ya enviada" en días anteriores a hoy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { weeklyDayToOrders, type EdiOrder } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore, type WeeklyView } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const THU = '20261203';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const FW = 'GM FORT WAYNE';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({ partCode: part, destinationName: dest, destinationId: '', pieces });
const st = () => useWeeklyPlanStore.getState();
const initialWeekly = useWeeklyPlanStore.getState();

function setup(demand: Record<string, EdiOrder[]>, view: WeeklyView, selectedDay: string | null = null, today = WED) {
  usePlanStore.setState({ ediDemandByDate: demand });
  st().init(today);
  useWeeklyPlanStore.setState({ view, selectedDay });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0)); // miércoles 2 dic 2026
  window.localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useCatalogStore.setState({ trailerTypes: DEFAULT_TRAILER_TYPES });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('todos los destinos como rutas del planeador', () => {
  it('Semana: Fort Wayne, Orion, Burton y Auburn tienen columna con camiones (+/−) aunque no haya demanda', async () => {
    const user = userEvent.setup();
    setup({ [WED]: [o(SLP_PART, SLP, 100), o('A1', FW, 40)] }, 'week');
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    for (const r of ['FORT_WAYNE', 'ORION', 'BURTON', 'AUBURN']) {
      expect(screen.getByTestId(`cell-${MON}-${r}`)).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Agregar camión Orion JUE 3' }));
    expect(st().plan.trucks.filter((t) => t.day === THU && t.routeKey === 'ORION')).toHaveLength(1);
    // Fort Wayne ya no es solo texto: el camión se lleva lo pedido (carga suelta).
    await user.click(screen.getByRole('button', { name: 'Agregar camión Fort Wayne MIÉ 2' }));
    expect(within(screen.getByTestId(`cell-${WED}-FORT_WAYNE`)).getByTestId('pallets-sent')).toHaveTextContent('1 pallet enviado');
  });

  it('Detalle: Fort Wayne es una ruta con camiones y sin "va por FedEx"; Auburn aparece', () => {
    setup({ [WED]: [o('A1', FW, 40)] }, 'today');
    st().setTruckCount(WED, 'FORT_WAYNE', 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.queryByText(/va por FedEx/)).not.toBeInTheDocument();
    const card = screen.getByRole('region', { name: 'Camión 1 Fort Wayne' });
    expect(within(card).getByTestId('pallets-sent')).toHaveTextContent('1 pallet enviado');
    expect(within(card).queryByRole('button', { name: 'Llenar' })).not.toBeInTheDocument();
    expect(screen.getByTestId('detail-route-AUBURN')).toBeInTheDocument();
    expect(screen.getByTestId('detail-route-ORION')).toBeInTheDocument();
  });
});

describe('+ Agregar pieza', () => {
  it('a una ruta sin camión ni demanda (Orion): busca la pieza, cantidad en piezas, crea camión y queda en la descarga', async () => {
    const user = userEvent.setup();
    setup({}, 'today');
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const route = screen.getByTestId('detail-route-ORION');
    await user.click(within(route).getByRole('button', { name: 'Agregar pieza Orion MIÉ 2' }));
    const dlg = screen.getByRole('dialog', { name: 'Agregar pieza' });
    await user.type(within(dlg).getByRole('searchbox', { name: 'Buscar cualquier pieza' }), 'zz-77');
    await user.click(within(dlg).getByRole('button', { name: 'Usar ZZ-77' }));
    const pcs = within(dlg).getByRole('spinbutton', { name: 'Piezas' });
    await user.clear(pcs);
    await user.type(pcs, '35');
    await user.click(within(dlg).getByRole('button', { name: 'Agregar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(weeklyDayToOrders(st().plan, WED)).toEqual([{ partCode: 'ZZ-77', destinationId: 'ORION', destinationName: 'ORION', pieces: 35 }]);
    expect(screen.getByRole('region', { name: 'Camión 1 Orion' })).toHaveTextContent('ZZ-77');
  });

  it('en tarimas a un camión con capacidad (SLP 25 pzs/tar) y avisa sobrecupo antes', async () => {
    const user = userEvent.setup();
    setup({ [WED]: [o(SLP_PART, SLP, 1350)] }, 'today');
    st().setTruckCount(WED, SLP_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const route = screen.getByTestId(`detail-route-${SLP_ROUTE}`);
    await user.click(within(route).getByRole('button', { name: 'Agregar pieza San Luis Potosí MIÉ 2' }));
    const dlg = screen.getByRole('dialog', { name: 'Agregar pieza' });
    await user.click(within(dlg).getAllByTestId('add-piece-choice')[0]!);
    const tar = within(dlg).getByRole('spinbutton', { name: 'Tarimas' });
    await user.clear(tar);
    await user.type(tar, '4'); // 100 pzs → 1450 / 1400 = 104 %
    await user.click(within(dlg).getByRole('button', { name: 'Agregar' }));
    const confirm = screen.getByRole('dialog', { name: /sobrecupo/ });
    expect(confirm).toHaveTextContent('104 %');
    await user.click(within(confirm).getByRole('button', { name: 'Agregar de todos modos' }));
    const t = st().plan.trucks.find((x) => x.day === WED && x.routeKey === SLP_ROUTE)!;
    expect(t.lines.map((l) => [l.pieces, l.extra])).toEqual([
      [1350, false],
      [100, true],
    ]);
  });
});

describe('vista Días', () => {
  it('4ª opción junto a Hoy / Mañana / Semana; navega entre LUN–SÁB y marca días con pendiente', async () => {
    const user = userEvent.setup();
    setup({ [THU]: [o(SLP_PART, SLP, 100)] }, 'week');
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const tabs = screen.getByRole('tablist', { name: 'Vista' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Hoy', 'Mañana', 'Semana', 'Días']);
    await user.click(within(tabs).getByRole('tab', { name: 'Días' }));
    // empieza en hoy
    expect(screen.getByTestId('day-detail')).toHaveAttribute('data-day', WED);
    expect(screen.queryByText('Totales de la semana')).not.toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Días de la semana' });
    expect(within(nav).getAllByRole('button', { name: /^(LUN|MAR|MIÉ|JUE|VIE|SÁB) / })).toHaveLength(6);
    expect(within(nav).getByRole('button', { name: /^JUE 3/ })).toHaveAttribute('data-pending', 'true');
    expect(within(nav).getByRole('button', { name: /^MAR 1/ })).toHaveAttribute('data-pending', 'false');
    await user.click(within(nav).getByRole('button', { name: 'Día siguiente' }));
    expect(screen.getByTestId('day-detail')).toHaveAttribute('data-day', THU);
    await user.click(within(nav).getByRole('button', { name: /^LUN 30/ }));
    expect(screen.getByTestId('day-detail')).toHaveAttribute('data-day', MON);
    expect(within(nav).getByRole('button', { name: 'Día anterior' })).toBeDisabled();
    expect(st().planDay).toBe(MON);
  });
});

describe('✓ Ya enviada (días anteriores a hoy)', () => {
  it('panel derecho: camiones de días anteriores llevan ✓ Ya enviada; los de hoy y después no', () => {
    setup({ [MON]: [o(SLP_PART, SLP, 100)], [THU]: [o(SLP_PART, SLP, 200)] }, 'today');
    st().setTruckCount(MON, SLP_ROUTE, 1);
    st().setTruckCount(THU, SLP_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const panel = screen.getByTestId('other-days-panel');
    const monTruck = st().plan.trucks.find((t) => t.day === MON)!;
    const thuTruck = st().plan.trucks.find((t) => t.day === THU)!;
    expect(within(panel).getByTestId(`other-truck-${monTruck.id}`)).toHaveTextContent('✓ Ya enviada');
    expect(within(panel).getByTestId(`other-truck-${thuTruck.id}`)).not.toHaveTextContent('Ya enviada');
  });

  it('detalle y semana de un día anterior: ✓ Ya enviada; sigue editable', async () => {
    const user = userEvent.setup();
    setup({ [TUE]: [o(SLP_PART, SLP, 100)], [WED]: [o(SLP_PART, SLP, 100)] }, 'week', TUE);
    st().setTruckCount(TUE, SLP_ROUTE, 1);
    st().setTruckCount(WED, SLP_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(within(screen.getByTestId(`cell-${TUE}-${SLP_ROUTE}`)).getByText('✓ Ya enviada')).toBeInTheDocument();
    expect(within(screen.getByTestId(`cell-${WED}-${SLP_ROUTE}`)).queryByText(/Ya enviada/)).not.toBeInTheDocument();
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    expect(within(card).getByText('✓ Ya enviada')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Quitar camión/ })).toBeEnabled();
    await user.click(within(card).getByRole('button', { name: /Quitar camión/ }));
    expect(st().plan.trucks.filter((t) => t.day === TUE)).toHaveLength(0);
  });
});

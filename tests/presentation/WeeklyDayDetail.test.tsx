import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { saveDownloadedGmPlan, type EdiOrder, type GmDailyPlanRow } from '@infrastructure/index';
import { CHANGED_AFTER_DOWNLOAD } from '@presentation/components/weekly/weekLabels';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const FRI = '20261204';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SPRING = 'GM SPRINGHILL';
const SPRING_ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SPRING_PART = '84000001';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}

const initialWeekly = useWeeklyPlanStore.getState();

/** Carga demanda, inicializa el lunes 30 nov y deja la vista lista. */
function setup(
  demand: Record<string, EdiOrder[]>,
  view: { view: 'today' | 'tomorrow' | 'week'; selectedDay?: string },
) {
  usePlanStore.setState({ ediDemandByDate: demand });
  useWeeklyPlanStore.getState().init(MON);
  useWeeklyPlanStore.setState({ view: view.view, selectedDay: view.selectedDay ?? null });
}

const st = () => useWeeklyPlanStore.getState();

/** En el selector de cantidad, elige "Todas las piezas (…)". */
async function pickAll(user: ReturnType<typeof userEvent.setup>) {
  const dialog = screen.getByRole('dialog', { name: /Cuántas piezas de/ });
  await user.click(within(dialog).getByRole('button', { name: /^Todas las piezas/ }));
}

/** En "¿Con qué pieza lo lleno?", elige "Automático (como antes)". */
async function pickAuto(user: ReturnType<typeof userEvent.setup>) {
  const dialog = screen.getByRole('dialog', { name: '¿Con qué pieza lo lleno?' });
  await user.click(within(dialog).getByRole('button', { name: 'Automático (como antes)' }));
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

describe('Detalle del día', () => {
  it('"Llenar a la mitad" en un camión vacío sin demanda muestra 28 tarimas extra en azul', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 2); // el 1° lleva las 56 tar; el 2° queda vacío
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const card = screen.getByRole('region', { name: 'Camión 2 San Luis Potosí' });
    expect(within(card).getByText('0 %')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Llenar a la mitad' }));
    await pickAuto(user);

    const chip = within(card)
      .getByText(/28 tar ·/)
      .closest('[data-testid="line-chip"]')!;
    expect(chip).toHaveTextContent(`${SLP_PART} · 28 tar · 700 pzs`);
    expect(chip.className).toMatch(/blue/);
    expect(within(card).getByText('50 %')).toBeInTheDocument();
  });

  it('"Mover a… miércoles" en un pendiente del viernes de Springhill pide confirmar el adelanto', async () => {
    const user = userEvent.setup();
    const onNotify = vi.fn();
    setup({ [FRI]: [o(SPRING_PART, SPRING, 180)] }, { view: 'week', selectedDay: FRI });
    render(<WeeklyPlannerPage onNotify={onNotify} />);

    const tray = screen.getByTestId(`pending-tray-${SPRING_ROUTE}`);
    const chip = within(tray).getByTestId('pending-chip');
    expect(chip).toHaveTextContent(`${SPRING_PART} · 10 tar · 180 pzs`);
    expect(chip.className).toMatch(/red/);

    await user.click(within(tray).getByRole('button', { name: `Mover ${SPRING_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'MIÉ 2' }));
    // Destino pendiente: solo "Todas" + número.
    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${SPRING_PART}` });
    expect(within(qty).queryByRole('button', { name: /Medio camión/ })).not.toBeInTheDocument();
    expect(within(qty).queryByRole('button', { name: /Camión completo/ })).not.toBeInTheDocument();
    await pickAll(user);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Este destino normalmente no se adelanta. ¿Adelantar de todos modos?');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(st().plan.moves).toHaveLength(0);
    expect(onNotify).not.toHaveBeenCalled();

    await user.click(within(tray).getByRole('button', { name: `Mover ${SPRING_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'MIÉ 2' }));
    await pickAll(user);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Adelantar' }));
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: FRI, toDay: WED, pieces: 180, dueDay: FRI })]);
    expect(onNotify).not.toHaveBeenCalled();
  });

  // Ronda 4b: Springhill / Factory Zero es carga suelta (sin capacidad): ya no hay Llenar /
  // Llenar a la mitad ni el diálogo de extra que tenían estas pruebas (antes: 3 pruebas de Llenar
  // en Springhill). El camión muestra los pallets enviados y la razón.
  it('Springhill: sin Llenar; muestra pallets enviados y por qué no se llena', () => {
    setup({ [WED]: [o(SPRING_PART, SPRING, 180)], [FRI]: [o(SPRING_PART, SPRING, 180)] }, { view: 'week', selectedDay: WED });
    st().setTruckCount(WED, SPRING_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Camión 1 Springhill / Factory Zero' });
    expect(within(card).queryByRole('button', { name: 'Llenar' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Llenar a la mitad' })).not.toBeInTheDocument();
    expect(within(card).getByText('No se llena (carga suelta)')).toBeInTheDocument();
    expect(within(card).getByTestId('pallets-sent')).toHaveTextContent('10 pallets enviados');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('"Mover a…" a un día posterior avisa "Se marcó como retraso"', async () => {
    const user = userEvent.setup();
    const onNotify = vi.fn();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    render(<WeeklyPlannerPage onNotify={onNotify} />);
    const tray = screen.getByTestId(`pending-tray-${SLP_ROUTE}`);
    await user.click(within(tray).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'MAR 1' }));
    await pickAll(user);
    expect(onNotify).toHaveBeenCalledWith('info', 'Se marcó como retraso');
    expect(
      within(screen.getByTestId('day-detail')).queryByTestId('pending-chip'),
    ).not.toBeInTheDocument();
  });

  it('"Mover a…" con número de piezas mueve solo esas (por defecto todas; tope el bloque)', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const tray = screen.getByTestId(`pending-tray-${SLP_ROUTE}`);
    await user.click(within(tray).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'MAR 1' }));
    const input = screen.getByRole('spinbutton', { name: `Piezas de ${SLP_PART} a mover` });
    expect(input).toHaveValue(1400);
    await user.clear(input);
    await user.type(input, '250');
    await user.click(screen.getByRole('button', { name: 'Mover' }));
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: MON, toDay: '20261201', pieces: 250 })]);
    // Un número mayor que el bloque se topa en el bloque.
    await user.click(within(tray).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'Quitar (no se embarca)' }));
    const again = screen.getByRole('spinbutton', { name: `Piezas de ${SLP_PART} a mover` });
    expect(again).toHaveValue(1150);
    await user.clear(again);
    await user.type(again, '9999');
    await user.click(screen.getByRole('button', { name: 'Mover' }));
    expect(st().plan.moves.at(-1)).toMatchObject({ toDay: 'REMOVED', pieces: 1150 });
  });

  it('"Quitar (no se embarca)" en el menú saca el pendiente', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const tray = screen.getByTestId(`pending-tray-${SLP_ROUTE}`);
    await user.click(within(tray).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'Quitar (no se embarca)' }));
    await pickAll(user);
    expect(st().plan.moves).toEqual([expect.objectContaining({ toDay: 'REMOVED', pieces: 1400 })]);
  });

  it('chip de línea: 📌 si está fijada; "Mover a…" lleva el bloque a pendiente de otro día', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    const chip = within(card).getByTestId('line-chip');
    expect(chip).toHaveTextContent(`${SLP_PART} · 56 tar · 1,400 pzs`);
    expect(chip).not.toHaveTextContent('📌');
    expect(within(card).getByText('100 %')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'MIÉ 2' }));
    await pickAll(user);
    expect(st().plan.trucks[0]!.lines).toHaveLength(0);
    expect(st().plan.moves).toEqual([
      expect.objectContaining({ fromDay: MON, toDay: WED, pieces: 1400 }),
    ]);
  });

  it('selector de remolque (53 ft por defecto) y "Quitar camión" quitan/cambian ese camión', async () => {
    const user = userEvent.setup();
    setup({}, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 2);
    const [first, second] = st().plan.trucks;
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const card2 = screen.getByRole('region', { name: 'Camión 2 San Luis Potosí' });
    const select = within(card2).getByLabelText('Tipo de remolque');
    expect(select).toHaveValue('53FT_SECA');
    await user.selectOptions(select, '48FT_SECA');
    expect(st().plan.trucks.find((t) => t.id === second!.id)!.trailerTypeId).toBe('48FT_SECA');

    const card1 = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    await user.click(within(card1).getByRole('button', { name: 'Quitar camión' }));
    expect(st().plan.trucks.map((t) => t.id)).toEqual([second!.id]);
    expect(first).toBeDefined();
  });

  it('la tira de días muestra los días de la semana como zonas para soltar', () => {
    setup({}, { view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const strip = screen.getByTestId('day-strip');
    expect(within(strip).getAllByTestId(/^day-drop-/)).toHaveLength(st().plan.days.length);
    expect(within(strip).getByText('MIÉ 2')).toBeInTheDocument();
  });

  it('Ronda 4c: un día pasado se edita completo (Llenar, stepper, mover a cualquier día)', async () => {
    const user = userEvent.setup();
    vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0)); // miércoles: el lunes ya pasó
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1400)] } });
    st().init('20261202');
    useWeeklyPlanStore.setState({ view: 'week', selectedDay: MON });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const detail = screen.getByTestId('day-detail');
    expect(within(detail).queryByText(/los camiones no cambian/)).not.toBeInTheDocument();
    expect(within(detail).queryByText(/Cerrado|Embarcado/)).not.toBeInTheDocument();
    await user.click(within(detail).getByRole('button', { name: `Agregar camión San Luis Potosí LUN 30` }));
    expect(st().plan.trucks.filter((t) => t.day === MON)).toHaveLength(1);
    const card = within(detail).getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    expect(within(card).getByRole('button', { name: 'Llenar' })).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    const menu = screen.getByRole('menu');
    // Todos los días, también el martes (pasado).
    expect(within(menu).getByRole('menuitem', { name: 'MAR 1' })).toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: 'JUE 3' }));
    await pickAll(user);
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: MON, toDay: '20261203', pieces: 1400 })]);
  });

  it('Ronda 4c: semana anterior se edita (sin "Solo lectura")', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { '20261123': [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Semana anterior' }));
    await user.click(screen.getByRole('button', { name: 'LUN 23' }));
    const detail = screen.getByTestId('day-detail');
    expect(screen.queryByText('Solo lectura')).not.toBeInTheDocument();
    expect(within(detail).getByRole('button', { name: `Mover ${SLP_PART} a…` })).toBeInTheDocument();
  });

  it('Ronda 4c: día descargado muestra "Descargado …" (no bloquea); si cambia, avisa volver a descargar', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 1);
    saveDownloadedGmPlan('2026-11-30', { GMS: 1, GMP: 1, GMM: 1, GMU: 1 }, { GMS: 1, GMP: 1, GMM: 1, GMU: 1 }, [
      { partCode: SLP_PART, gmDestination: SLP, pieces: 1400 } as GmDailyPlanRow,
    ]);
    st().refreshDownloads();
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const detail = screen.getByTestId('day-detail');
    const header = within(detail).getAllByTestId('download-badge')[0]!;
    expect(within(header).getByText(/^Descargado /)).toBeInTheDocument();
    expect(within(detail).queryByText(CHANGED_AFTER_DOWNLOAD)).not.toBeInTheDocument();
    // La zona de soltar de LUN 30 también lo muestra y sigue activa.
    expect(within(screen.getByTestId(`day-drop-${MON}`)).getByText(/^Descargado /)).toBeInTheDocument();

    const card = within(detail).getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    await user.click(within(card).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'MAR 1' }));
    await pickAll(user);
    expect(st().plan.trucks[0]!.lines).toEqual([]);
    expect(within(detail).getByText(CHANGED_AFTER_DOWNLOAD)).toBeInTheDocument();
  });

  it('vista Mañana muestra el detalle del martes', () => {
    setup({}, { view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.getByTestId('day-detail')).toHaveAttribute('data-day', '20261201');
  });

  it('vista Hoy: el panel "Demanda de otros días" trae lo de mañana a un camión de hoy con "Medio camión"', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 250)], [TUE]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 1); // 10 tar de hoy
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const panel = screen.getByRole('complementary', { name: 'Demanda de otros días' });
    const chip = within(panel).getByTestId('other-day-chip');
    expect(chip).toHaveTextContent(`${SLP_PART} · 56 tar · 1,400 pzs · ${SLP}`);
    expect(within(panel).getByText('MAR 1')).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'LUN 30 · Camión 1' }));
    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${SLP_PART}` });
    expect(within(qty).getByRole('button', { name: 'Medio camión (450 pzs)' })).toBeInTheDocument();
    expect(within(qty).getByRole('button', { name: 'Camión completo (1,150 pzs)' })).toBeInTheDocument();
    expect(within(qty).getByRole('button', { name: 'Todas las piezas (1,400 pzs)' })).toBeInTheDocument();
    await user.click(within(qty).getByRole('button', { name: 'Medio camión (450 pzs)' }));

    const truck = st().plan.trucks[0]!;
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 450, dueDay: TUE })]);
    expect(truck.lines.at(-1)).toMatchObject({ pieces: 450, pallets: 18, pinned: true, moveIds: [st().plan.moves[0]!.id] });
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    expect(within(card).getByText('50 %')).toBeInTheDocument();
    expect(within(panel).getByTestId('other-day-chip')).toHaveTextContent(`${SLP_PART} · 38 tar · 950 pzs`);
  });

  it('mover de más a un camión pide confirmar el sobrecupo y la tarjeta muestra "Sobrecupo"', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)], [TUE]: [o(SLP_PART, SLP, 100)] }, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 1); // lleno
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const panel = screen.getByRole('complementary', { name: 'Demanda de otros días' });
    await user.click(within(panel).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'LUN 30 · Camión 1' }));
    // Camión lleno y bloque menor que medio camión: solo "Todas".
    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${SLP_PART}` });
    expect(within(qty).getAllByRole('button', { name: /pzs\)$/ })).toHaveLength(1);
    await pickAll(user);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('El camión queda en 107 % (sobrecupo). ¿Mover de todos modos?');
    await user.click(within(dialog).getByRole('button', { name: 'Mover de todos modos' }));
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    expect(within(card).getByText('Sobrecupo').className).toMatch(/red/);
    expect(within(card).getByText('107 %')).toBeInTheDocument();
  });

  it('"Mover a…" de una línea lista camiones de otros días abiertos de la misma ruta', async () => {
    const user = userEvent.setup();
    setup({ [MON]: [o(SLP_PART, SLP, 1400)] }, { view: 'today' });
    st().setTruckCount(MON, SLP_ROUTE, 1);
    st().setTruckCount(WED, SLP_ROUTE, 1);
    st().setTruckCount(WED, SPRING_ROUTE, 1);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    await user.click(within(card).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem', { name: /Camión/ }).map((b) => b.textContent)).toEqual(['MIÉ 2 · Camión 1']);
    await user.click(within(menu).getByRole('menuitem', { name: 'MIÉ 2 · Camión 1' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Medio camión (700 pzs)' }));
    expect(st().plan.trucks.find((t) => t.day === WED && t.routeKey === SLP_ROUTE)!.lines).toEqual([
      expect.objectContaining({ pieces: 700, pallets: 28 }),
    ]);
  });
});

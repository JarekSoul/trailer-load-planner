import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as DndKit from '@dnd-kit/core';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { pendingPartsFor, saveDownloadedGmPlan, type EdiOrder, type GmDailyPlanRow } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

/** Igual que WeeklyDragOtherDays / WeeklyRonda2: se guardan onDragEnd y los `data` para simular el soltar. */
const dnd = vi.hoisted(() => ({
  onDragEnd: null as null | ((e: unknown) => void),
  draggables: new Map<string, unknown>(),
  droppables: new Map<string, unknown>(),
}));

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof DndKit>();
  return {
    ...actual,
    DndContext: (props: Parameters<typeof actual.DndContext>[0]) => {
      dnd.onDragEnd = (props.onDragEnd as (e: unknown) => void) ?? null;
      return <actual.DndContext {...props} />;
    },
    useDraggable: (args: Parameters<typeof actual.useDraggable>[0]) => {
      dnd.draggables.set(String(args.id), args.data);
      return actual.useDraggable(args);
    },
    useDroppable: (args: Parameters<typeof actual.useDroppable>[0]) => {
      dnd.droppables.set(String(args.id), args.data);
      return actual.useDroppable(args);
    },
  };
});

const MON = '20261130';
const TUE = '20261201';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SPRING = 'GM SPRINGHILL';
const SPRING_ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SPRING_PART = '84000001';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({
  partCode: part,
  destinationName: dest,
  destinationId: '',
  pieces,
});
const st = () => useWeeklyPlanStore.getState();
const initialWeekly = useWeeklyPlanStore.getState();

function drop(dragId: string, dropId: string) {
  const source = dnd.draggables.get(dragId);
  const target = dnd.droppables.get(dropId);
  expect(source, `draggable ${dragId}`).toBeDefined();
  expect(target, `droppable ${dropId}`).toBeDefined();
  act(() => {
    dnd.onDragEnd!({ active: { id: dragId, data: { current: source } }, over: { id: dropId, data: { current: target } } });
  });
}

const trucksOf = (day: string) => st().plan.trucks.filter((t) => t.day === day && t.routeKey === SLP_ROUTE);
const qtyDialog = (part = SLP_PART) => screen.getByRole('dialog', { name: `Cuántas piezas de ${part}` });
const ZERO = { GMS: 0, GMP: 0, GMM: 0, GMU: 0 };
/** Marca el día como embarcado (Plan del Día GM descargado) antes de init. */
const ship = (iso: string) =>
  saveDownloadedGmPlan(iso, ZERO, ZERO, [{ partCode: SLP_PART, gmDestination: SLP, pieces: 250 } as GmDailyPlanRow]);
const passDialog = (part = SLP_PART) => screen.getByRole('dialog', { name: `Pasar ${part} a hoy` });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0)); // lunes 30 nov 2026
  window.localStorage.clear();
  dnd.onDragEnd = null;
  dnd.draggables.clear();
  dnd.droppables.clear();
  useCatalogStore.setState({ trailerTypes: DEFAULT_TRAILER_TYPES, parts: [] });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

afterEach(() => {
  vi.useRealTimers();
});

/** Hoy (lunes) 250 pzs en 1 camión; mañana 500 pzs en 1 camión. */
function setupTodayAndTomorrow(todayTrucks = 1) {
  usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 250)], [TUE]: [o(SLP_PART, SLP, 500)] } });
  st().init(MON);
  st().setTruckCount(MON, SLP_ROUTE, todayTrucks);
  st().setTruckCount(TUE, SLP_ROUTE, 1);
  useWeeklyPlanStore.setState({ history: [], future: [] });
}

describe('Panel "Demanda de otros días" muestra lo que ya va en camión', () => {
  it('vista Hoy: la línea del camión de mañana se arrastra al camión de hoy con medio camión', async () => {
    const user = userEvent.setup();
    setupTodayAndTomorrow();
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const tueTruck = trucksOf(TUE)[0]!;
    const tueLine = tueTruck.lines[0]!;
    const monTruck = trucksOf(MON)[0]!;

    const box = within(screen.getByTestId('other-days-panel')).getByTestId(`other-truck-${tueTruck.id}`);
    expect(box).toHaveTextContent('En camión 1 San Luis Potosí');
    const chip = within(box).getByTestId('other-line-chip');
    expect(chip).toHaveTextContent(`${SLP_PART} · 20 tar · 500 pzs · ${SLP}`);

    drop(`other-line:${tueLine.id}`, `truck:${monTruck.id}`);
    // Hoy va en 10/56 tarimas: medio camión = 18 tar = 450 pzs; completo (1,150) > 500 → solo "Todas".
    const qty = qtyDialog();
    expect(qty).toHaveTextContent('A: LUN 30 · Camión 1');
    expect(within(qty).queryByRole('button', { name: /Camión completo/ })).not.toBeInTheDocument();
    await user.click(within(qty).getByRole('button', { name: 'Medio camión (450 pzs)' }));

    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 450, dueDay: TUE })]);
    expect(trucksOf(TUE)[0]!.lines).toEqual([expect.objectContaining({ pieces: 50, pallets: 2 })]);
    expect(trucksOf(MON)[0]!.lines.at(-1)).toMatchObject({ pieces: 450, pallets: 18, pinned: true, moveIds: [st().plan.moves[0]!.id] });
    // Mañana no se rellena sola ni se queda con pendiente.
    expect(pendingPartsFor(st().plan, st().items, TUE, SLP_ROUTE)).toEqual([]);
    expect(within(box).getByTestId('other-line-chip')).toHaveTextContent(`${SLP_PART} · 2 tar · 50 pzs`);

    act(() => st().undo());
    expect(st().plan.moves).toEqual([]);
    expect(trucksOf(TUE)[0]!.lines).toEqual([expect.objectContaining({ pieces: 500 })]);
  });

  it('soltar la línea de mañana en el pendiente de hoy pregunta cuántas piezas', async () => {
    const user = userEvent.setup();
    setupTodayAndTomorrow(0);
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const tueLine = trucksOf(TUE)[0]!.lines[0]!;

    drop(`other-line:${tueLine.id}`, `pending:${MON}:${SLP_ROUTE}`);
    const qty = qtyDialog();
    expect(qty).toHaveTextContent('A: Pendiente LUN 30');
    expect(within(qty).queryByRole('button', { name: /Medio camión/ })).not.toBeInTheDocument();
    const input = within(qty).getByRole('spinbutton', { name: `Piezas de ${SLP_PART} a mover` });
    await user.clear(input);
    await user.type(input, '100');
    await user.click(within(qty).getByRole('button', { name: 'Mover' }));

    expect(trucksOf(TUE)[0]!.lines).toEqual([expect.objectContaining({ pieces: 400 })]);
    expect(pendingPartsFor(st().plan, st().items, MON, SLP_ROUTE)).toEqual([expect.objectContaining({ pieces: 350 })]);
  });

  it('Ronda 4c: también lista camiones de días ya descargados (se pueden traer)', () => {
    setupTodayAndTomorrow();
    ship('2026-12-01');
    st().refreshDownloads();
    expect(st().downloaded.has(TUE)).toBe(true);
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.getAllByTestId('other-line-chip').length).toBeGreaterThan(0);
  });
});

describe('"Pasar a hoy" desde la vista Mañana', () => {
  it('línea de camión de mañana → camión de hoy', async () => {
    const user = userEvent.setup();
    setupTodayAndTomorrow();
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.getByTestId('day-detail')).toHaveAttribute('data-day', TUE);
    const monTruck = trucksOf(MON)[0]!;

    const chip = screen.getByTestId('line-chip');
    await user.click(within(chip).getByRole('button', { name: `Pasar ${SLP_PART} a hoy` }));
    const pass = passDialog();
    expect(pass).toHaveTextContent('LUN 30');
    expect(within(pass).queryByRole('button', { name: 'Agregar camión hoy y cargar' })).not.toBeInTheDocument();
    await user.click(within(pass).getByRole('button', { name: 'Camión 1 San Luis Potosí (18 %)' }));

    await user.click(within(qtyDialog()).getByRole('button', { name: 'Todas las piezas (500 pzs)' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trucksOf(TUE)[0]!.lines).toEqual([]);
    expect(trucksOf(MON)[0]!.id).toBe(monTruck.id);
    expect(trucksOf(MON)[0]!.lines.at(-1)).toMatchObject({ pieces: 500, pinned: true });
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 500 })]);
    expect(st().history).toHaveLength(1);
  });

  it('pendiente de mañana → pendiente de hoy', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 250)], [TUE]: [o(SLP_PART, SLP, 500)] } });
    st().init(MON);
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    const chip = screen.getByTestId('pending-chip');
    await user.click(within(chip).getByRole('button', { name: `Pasar ${SLP_PART} a hoy` }));
    await user.click(within(passDialog()).getByRole('button', { name: 'Pendiente de hoy' }));
    const qty = qtyDialog();
    expect(qty).toHaveTextContent('A: Pendiente LUN 30');
    await user.click(within(qty).getByRole('button', { name: 'Todas las piezas (500 pzs)' }));

    expect(pendingPartsFor(st().plan, st().items, TUE, SLP_ROUTE)).toEqual([]);
    expect(pendingPartsFor(st().plan, st().items, MON, SLP_ROUTE)).toEqual([expect.objectContaining({ pieces: 750 })]);
  });

  it('sin camión hoy: "Agregar camión hoy y cargar" sube el conteo a 1 y carga ahí (un solo deshacer)', async () => {
    const user = userEvent.setup();
    setupTodayAndTomorrow(0);
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(trucksOf(MON)).toHaveLength(0);

    await user.click(within(screen.getByTestId('line-chip')).getByRole('button', { name: `Pasar ${SLP_PART} a hoy` }));
    const pass = passDialog();
    expect(within(pass).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Pendiente de hoy',
      'Agregar camión hoy y cargar',
      'Cancelar',
    ]);
    await user.click(within(pass).getByRole('button', { name: 'Agregar camión hoy y cargar' }));

    // El camión nuevo se llena primero con lo de hoy (250 pzs = 10 tar) → medio camión = 450 pzs.
    const qty = qtyDialog();
    expect(qty).toHaveTextContent('A: LUN 30 · Camión nuevo');
    await user.click(within(qty).getByRole('button', { name: 'Medio camión (450 pzs)' }));

    const mon = trucksOf(MON);
    expect(mon).toHaveLength(1);
    expect(mon[0]!.lines).toEqual([
      expect.objectContaining({ pieces: 250, pinned: false }),
      expect.objectContaining({ pieces: 450, pinned: true, moveIds: [st().plan.moves[0]!.id] }),
    ]);
    expect(trucksOf(TUE)[0]!.lines).toEqual([expect.objectContaining({ pieces: 50 })]);
    expect(st().history).toHaveLength(1);

    act(() => st().undo());
    expect(trucksOf(MON)).toHaveLength(0);
    expect(trucksOf(TUE)[0]!.lines).toEqual([expect.objectContaining({ pieces: 500 })]);
    expect(st().plan.moves).toEqual([]);
  });

  it('Springhill con camión nuevo: pide confirmar el adelanto antes de agregar el camión', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [TUE]: [o(SPRING_PART, SPRING, 180)] } });
    st().init(MON);
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    await user.click(within(screen.getByTestId('pending-chip')).getByRole('button', { name: `Pasar ${SPRING_PART} a hoy` }));
    await user.click(within(passDialog(SPRING_PART)).getByRole('button', { name: 'Agregar camión hoy y cargar' }));
    await user.click(within(qtyDialog(SPRING_PART)).getByRole('button', { name: 'Todas las piezas (180 pzs)' }));
    const confirm = screen.getByRole('dialog');
    expect(confirm).toHaveTextContent('Este destino normalmente no se adelanta. ¿Adelantar de todos modos?');
    expect(st().plan.trucks).toHaveLength(0);

    await user.click(within(confirm).getByRole('button', { name: 'Adelantar' }));
    const mon = st().plan.trucks.filter((t) => t.day === MON && t.routeKey === SPRING_ROUTE);
    expect(mon).toHaveLength(1);
    expect(mon[0]!.lines).toEqual([expect.objectContaining({ pieces: 180, pinned: true })]);
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 180 })]);
  });

  it('cancelar no cambia nada', async () => {
    const user = userEvent.setup();
    setupTodayAndTomorrow(0);
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(within(screen.getByTestId('line-chip')).getByRole('button', { name: `Pasar ${SLP_PART} a hoy` }));
    await user.click(within(passDialog()).getByRole('button', { name: 'Agregar camión hoy y cargar' }));
    await user.click(within(qtyDialog()).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trucksOf(MON)).toHaveLength(0);
    expect(st().history).toHaveLength(0);
  });
});

describe('"Pasar a hoy" con hoy ya descargado (Ronda 4c)', () => {
  it('sí aparece: hoy descargado sigue recibiendo carga', () => {
    setupTodayAndTomorrow();
    ship('2026-11-30');
    st().refreshDownloads();
    expect(st().downloaded.has(MON)).toBe(true);
    useWeeklyPlanStore.setState({ view: 'tomorrow' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(within(screen.getByTestId('line-chip')).getByRole('button', { name: `Pasar ${SLP_PART} a hoy` })).toBeInTheDocument();
  });
});

describe('"Pasar a hoy" no aparece', () => {
  it('en la vista Hoy', () => {
    setupTodayAndTomorrow();
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.getAllByTestId('line-chip').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /a hoy$/ })).not.toBeInTheDocument();
  });

  it('en el detalle de un día que no es hoy desde Semana sí aparece', () => {
    setupTodayAndTomorrow();
    useWeeklyPlanStore.setState({ view: 'week', selectedDay: TUE });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const detail = screen.getByTestId('day-detail');
    expect(within(detail).getByRole('button', { name: `Pasar ${SLP_PART} a hoy` })).toBeInTheDocument();
  });
});

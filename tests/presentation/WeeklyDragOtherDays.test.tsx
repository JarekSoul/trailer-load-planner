import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as DndKit from '@dnd-kit/core';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { pendingPartsFor, type EdiOrder } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

/**
 * jsdom no tiene layout, así que el arrastre real de dnd-kit no encuentra destinos. Se envuelve
 * @dnd-kit/core para guardar el onDragEnd del DndContext y los `data` de cada draggable /
 * droppable, y se simula el "soltar" con los datos que la UI registró.
 */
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0)); // lunes 30 nov 2026
  window.localStorage.clear();
  dnd.onDragEnd = null;
  dnd.draggables.clear();
  dnd.droppables.clear();
  useCatalogStore.setState({ trailerTypes: DEFAULT_TRAILER_TYPES });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Arrastrar "Demanda de otros días" a un camión de hoy', () => {
  it('vista Hoy: suelto el pendiente de mañana en el camión de hoy y elijo 300 piezas', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 250)], [TUE]: [o(SLP_PART, SLP, 1400)] } });
    st().init(MON);
    st().setTruckCount(MON, SLP_ROUTE, 1);
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.getByTestId('day-detail')).toHaveAttribute('data-day', MON);
    const truck = st().plan.trucks[0]!;

    drop(`other:${TUE}:${SLP_PART}:${SLP}`, `truck:${truck.id}`);

    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${SLP_PART}` });
    expect(qty).toHaveTextContent('A: LUN 30 · Camión 1');
    const input = within(qty).getByRole('spinbutton', { name: 'Piezas de 26456296 a mover' });
    await user.clear(input);
    await user.type(input, '300');
    await user.click(within(qty).getByRole('button', { name: 'Mover' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 300, dueDay: TUE })]);
    const lines = st().plan.trucks[0]!.lines;
    expect(lines).toHaveLength(2);
    expect(lines.at(-1)).toMatchObject({ pieces: 300, pallets: 12, pinned: true, moveIds: [st().plan.moves[0]!.id] });
    // Quitar el camión regresa lo adelantado a mañana.
    st().removeTruck(truck.id);
    expect(pendingPartsFor(st().plan, st().items, TUE, SLP_ROUTE)).toEqual([expect.objectContaining({ pieces: 1400 })]);
  });

  it('Springhill: soltar lo de mañana en el camión de hoy pide confirmar el adelanto', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [TUE]: [o(SPRING_PART, SPRING, 180)] } });
    st().init(MON);
    st().setTruckCount(MON, SPRING_ROUTE, 1);
    useWeeklyPlanStore.setState({ view: 'today' });
    const onNotify = vi.fn();
    render(<WeeklyPlannerPage onNotify={onNotify} />);
    const truck = st().plan.trucks[0]!;

    drop(`other:${TUE}:${SPRING_PART}:${SPRING}`, `truck:${truck.id}`);
    // 26 tarimas por camión, 18 pzs por tarima: medio = 13 tar = 234 > 180 → solo "Todas".
    await user.click(screen.getByRole('button', { name: 'Todas las piezas (180 pzs)' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Este destino normalmente no se adelanta. ¿Adelantar de todos modos?');
    expect(st().plan.moves).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Adelantar' }));
    expect(onNotify).not.toHaveBeenCalled();
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 180, dueDay: TUE })]);
    expect(st().plan.trucks[0]!.lines).toEqual([expect.objectContaining({ pieces: 180, pallets: 10, extra: false })]);
  });

  it('soltar en pendiente de otro día mueve el bloque completo sin selector', () => {
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 250)] } });
    st().init(MON);
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    drop(`pending:${MON}:${SLP_PART}:${SLP}`, `day:${TUE}`);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: MON, toDay: TUE, pieces: 250 })]);
  });
});

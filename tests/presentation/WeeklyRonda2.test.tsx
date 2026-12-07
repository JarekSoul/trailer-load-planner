import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as DndKit from '@dnd-kit/core';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import {
  fillTruck,
  pendingPartsFor,
  removedDemand,
  saveGmLabelSpecs,
  weekTotals,
  type EdiOrder,
} from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';
import { FillPartDialog } from '@presentation/components/weekly/FillPartDialog';

/** Igual que WeeklyDragOtherDays: se guardan onDragEnd y los `data` para simular el soltar. */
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
const WED = '20261202';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';
const SLP_PART2 = '26456297';
const SLP_PART3 = '26456298';
const SPRING = 'GM SPRINGHILL';
const FZ = 'GM FACTORY ZERO';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({
  partCode: part,
  destinationName: dest,
  destinationId: '',
  pieces,
});
const st = () => useWeeklyPlanStore.getState();
const initialWeekly = useWeeklyPlanStore.getState();
const slpTotals = () => weekTotals(st().plan, st().items).find((t) => t.routeKey === SLP_ROUTE)!;

function drop(dragId: string, dropId: string) {
  const source = dnd.draggables.get(dragId);
  const target = dnd.droppables.get(dropId);
  expect(source, `draggable ${dragId}`).toBeDefined();
  expect(target, `droppable ${dropId}`).toBeDefined();
  act(() => {
    dnd.onDragEnd!({ active: { id: dragId, data: { current: source } }, over: { id: dropId, data: { current: target } } });
  });
}

function fillDialog() {
  return screen.getByRole('dialog', { name: '¿Con qué pieza lo lleno?' });
}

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

describe('"Quitar (no se embarca)" regresa al panel', () => {
  it('lo quitado aparece en "No se embarca" y arrastrarlo al camión de hoy restaura la demanda y los totales', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 250)] } });
    st().init(MON);
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.queryByTestId('removed-group')).not.toBeInTheDocument();

    drop(`pending:${MON}:${SLP_PART}:${SLP}`, `removed:${MON}:${SLP_ROUTE}`);
    expect(slpTotals().demandPieces).toBe(0);
    const group = screen.getByTestId('removed-group');
    expect(group).toHaveTextContent('No se embarca');
    expect(group).toHaveTextContent('Entrega LUN 30');
    const chip = within(group).getByTestId('removed-chip');
    expect(chip).toHaveTextContent(`${SLP_PART} · 10 tar · 250 pzs · ${SLP}`);
    expect(chip.className).toMatch(/slate-100/);

    // "Mover a…" de lo quitado no ofrece "Quitar".
    await user.click(within(chip).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    expect(screen.queryByRole('menuitem', { name: 'Quitar (no se embarca)' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    act(() => st().setTruckCount(MON, SLP_ROUTE, 1));
    const truck = st().plan.trucks[0]!;
    expect(truck.lines).toHaveLength(0);

    drop(`quitado:${MON}:${SLP_PART}:${SLP}`, `truck:${truck.id}`);
    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${SLP_PART}` });
    await user.click(within(qty).getByRole('button', { name: 'Todas las piezas (250 pzs)' }));

    expect(st().plan.moves.at(-1)).toMatchObject({ fromDay: 'REMOVED', toDay: MON, dueDay: MON, pieces: 250 });
    expect(st().plan.trucks[0]!.lines).toEqual([expect.objectContaining({ pieces: 250, pallets: 10, extra: false })]);
    expect(removedDemand(st().plan, st().items)).toEqual([]);
    expect(screen.queryByTestId('removed-group')).not.toBeInTheDocument();
    expect(slpTotals()).toMatchObject({ demandPieces: 250, plannedPieces: 250 });

    // Deshacer regresa a "No se embarca".
    act(() => st().undo());
    expect(within(screen.getByTestId('removed-group')).getByTestId('removed-chip')).toBeInTheDocument();
    expect(slpTotals().demandPieces).toBe(0);
  });

  it('"Mover a…" de lo quitado lo regresa al pendiente de un día abierto', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 250)] } });
    st().init(MON);
    useWeeklyPlanStore.setState({ view: 'today' });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    drop(`pending:${MON}:${SLP_PART}:${SLP}`, `removed:${MON}:${SLP_ROUTE}`);

    const chip = within(screen.getByTestId('removed-group')).getByTestId('removed-chip');
    await user.click(within(chip).getByRole('button', { name: `Mover ${SLP_PART} a…` }));
    await user.click(screen.getByRole('menuitem', { name: 'LUN 30' }));
    const qty = screen.getByRole('dialog', { name: `Cuántas piezas de ${SLP_PART}` });
    await user.click(within(qty).getByRole('button', { name: /^Todas las piezas/ }));
    expect(pendingPartsFor(st().plan, st().items, MON, SLP_ROUTE)).toEqual([expect.objectContaining({ pieces: 250 })]);
    expect(screen.queryByTestId('removed-group')).not.toBeInTheDocument();
  });
});

describe('Llenar pregunta con qué pieza', () => {
  function setupSlp() {
    usePlanStore.setState({
      ediDemandByDate: {
        [MON]: [o(SLP_PART3, SLP, 250)],
        [TUE]: [o(SLP_PART, SLP, 500)],
        [WED]: [o(SLP_PART2, SLP, 200)],
      },
    });
    st().init(MON);
    st().setTruckCount(MON, SLP_ROUTE, 1); // lleva las 250 de PART3
    useWeeklyPlanStore.setState({ view: 'today' });
  }

  it('destacadas en orden (pendiente de hoy, de la semana, parte) incluyendo las de la hoja Etiquetas', async () => {
    const user = userEvent.setup();
    saveGmLabelSpecs([
      { destination: 'SAN LUIS POTOSI', gmCode: SLP, truckGroupKey: SLP_ROUTE, partCode: '26456200', values: {} },
      { destination: 'SILAO', gmCode: 'GM SILAO', truckGroupKey: 'SILAO', partCode: '11111111', values: {} },
    ]);
    setupSlp();
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    await user.click(within(card).getByRole('button', { name: 'Llenar' }));

    const dialog = fillDialog();
    expect(dialog).toHaveTextContent('Llenar (100 %) · Camión 1 San Luis Potosí');
    const names = within(dialog)
      .getAllByTestId('fill-choice')
      .map((b) => b.textContent);
    expect(names).toEqual([
      `${SLP_PART}Hoy 0 pzs · Semana 500 pzs`,
      `${SLP_PART2}Hoy 0 pzs · Semana 200 pzs`,
      '26456200Hoy 0 pzs · Semana 0 pzs',
      `${SLP_PART3}Hoy 0 pzs · Semana 0 pzs`,
    ]);
    expect(within(dialog).getByRole('button', { name: 'Automático (como antes)' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(st().plan.trucks[0]!.lines).toHaveLength(1);
  });

  it('con una pieza elegida: pendiente → adelanto → extra en azul más allá de la demanda; deshacer lo revierte', async () => {
    const user = userEvent.setup();
    setupSlp();
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    await user.click(within(card).getByRole('button', { name: 'Llenar' }));
    await user.click(within(fillDialog()).getAllByTestId('fill-choice')[0]!);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(st().plan.moves).toEqual([expect.objectContaining({ fromDay: TUE, toDay: MON, pieces: 500, dueDay: TUE })]);
    const lines = st().plan.trucks[0]!.lines;
    expect(lines.map((l) => [l.partCode, l.pieces, l.pallets, l.extra])).toEqual([
      [SLP_PART3, 250, 10, false],
      [SLP_PART, 500, 20, false],
      [SLP_PART, 650, 26, true],
    ]);
    expect(lines[1]!.moveIds).toEqual([st().plan.moves[0]!.id]);
    const extraChip = within(card)
      .getByText(/26 tar ·/)
      .closest('[data-testid="line-chip"]')!;
    expect(extraChip.className).toMatch(/blue/);
    expect(within(card).getByText('100 %')).toBeInTheDocument();
    // WED (otra parte) no se tocó.
    expect(pendingPartsFor(st().plan, st().items, WED, SLP_ROUTE)).toEqual([expect.objectContaining({ pieces: 200 })]);

    act(() => st().undo());
    expect(st().plan.moves).toHaveLength(0);
    expect(st().plan.trucks[0]!.lines).toHaveLength(1);
  });

  it('"Automático (como antes)" hace el Llenar de siempre', async () => {
    const user = userEvent.setup();
    setupSlp();
    const expected = fillTruck(st().plan, st().items, st().plan.trucks[0]!.id, 1, true);
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Camión 1 San Luis Potosí' });
    await user.click(within(card).getByRole('button', { name: 'Llenar' }));
    await user.click(within(fillDialog()).getByRole('button', { name: 'Automático (como antes)' }));
    const strip = (ls: { partCode: string; pieces: number; extra: boolean }[]) =>
      ls.map((l) => [l.partCode, l.pieces, l.extra]);
    expect(strip(st().plan.trucks[0]!.lines)).toEqual(strip(expected.plan.trucks[0]!.lines));
    expect(st().plan.moves.map((m) => [m.fromDay, m.partCode, m.pieces])).toEqual(
      expected.plan.moves.map((m) => [m.fromDay, m.partCode, m.pieces]),
    );
  });

  // Ronda 4b: Springhill / Factory Zero es carga suelta y ya no ofrece Llenar (antes: confirmar
  // adelanto y extra contra 26 tarimas). El selector de destino del diálogo se prueba directo.
  it('buscador del diálogo: con varios destinos se elige el destino antes de llenar', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(
      <FillPartDialog
        target={0.5}
        truckName="Camión 1"
        choices={[]}
        searchParts={['84000777', '26456296']}
        destinations={[SPRING, FZ]}
        onAuto={vi.fn()}
        onPick={onPick}
        onCancel={vi.fn()}
      />,
    );
    const dialog = fillDialog();
    await user.type(within(dialog).getByRole('searchbox', { name: 'Buscar cualquier pieza' }), '777');
    await user.click(within(dialog).getByRole('listitem'));
    await user.selectOptions(within(dialog).getByRole('combobox'), FZ);
    await user.click(within(dialog).getByRole('button', { name: 'Llenar con 84000777' }));
    expect(onPick).toHaveBeenCalledWith('84000777', FZ);
  });
});

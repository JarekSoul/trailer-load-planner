import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import type { EdiOrder } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';
import { App } from '../../src/App';

const MON = '20261130';
const SLP = 'GM SAN LUIS P';
const SLP_PART = '26456296';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}

const initialWeekly = useWeeklyPlanStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0)); // lunes 30 nov 2026
  window.localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Planeador semanal', () => {
  it('aparece "Planeador semanal" en el menú y ya no "Tablero de carga"', async () => {
    useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES, loaded: false });
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Planeador semanal' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tablero de carga' })).not.toBeInTheDocument();
    expect(screen.getByText('Semana del lun 30 nov')).toBeInTheDocument();
  });

  it('sin EDI muestra el aviso para cargarlo', () => {
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(screen.getByText('Carga el EDI en Plan del día para ver la demanda')).toBeInTheDocument();
  });

  it('+ en lunes SLP pone 1 camión, badge "⚠ 14 tar" y totales "Faltan 1 camión"', async () => {
    const user = userEvent.setup();
    // 70 tarimas × 25 pzs = 1,750 pzs; un camión SLP lleva 56 tarimas
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1750)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);

    expect(screen.queryByText('Carga el EDI en Plan del día para ver la demanda')).not.toBeInTheDocument();
    const cell = await screen.findByTestId(`cell-${MON}-SAN_LUIS_POTOSI`);
    expect(within(cell).getByText('⚠ 70 tar')).toBeInTheDocument();

    await user.click(within(cell).getByRole('button', { name: 'Agregar camión San Luis Potosí LUN 30' }));

    expect(within(cell).getByLabelText('Camiones San Luis Potosí LUN 30')).toHaveTextContent('1');
    expect(within(cell).getByText('⚠ 14 tar')).toBeInTheDocument();
    expect(within(screen.getByTestId('weekly-totals')).getByText('Faltan 1 camión')).toBeInTheDocument();
  });

  it('la demanda que llega después del montaje se refleja (syncDemand)', async () => {
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1750)] } });
    const cell = await screen.findByTestId(`cell-${MON}-SAN_LUIS_POTOSI`);
    expect(within(cell).getByText('⚠ 70 tar')).toBeInTheDocument();
  });

  it('‹ va a la semana anterior (editable, Ronda 4c); › regresa', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1750)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    // Ronda 7: › ya no está deshabilitado en la semana de hoy (el viernes/sábado se planea la siguiente).
    expect(screen.getByRole('button', { name: 'Semana siguiente' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Semana anterior' }));
    expect(screen.getByText('Semana del lun 23 nov')).toBeInTheDocument();
    expect(screen.queryByText('Solo lectura')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar plan del LUN 23' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Semana siguiente' }));
    expect(screen.getByText('Semana del lun 30 nov')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agregar camión San Luis Potosí LUN 30' })).toBeInTheDocument();
  });

  it('muestra lastMessage del store con onNotify(error)', async () => {
    const onNotify = vi.fn();
    render(<WeeklyPlannerPage onNotify={onNotify} />);
    useWeeklyPlanStore.setState({ lastMessage: 'Ese día ya se embarcó' });
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('error', 'Ese día ya se embarcó'));
  });

  it('clic en el nombre del día lo selecciona', async () => {
    const user = userEvent.setup();
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'MAR 1' }));
    expect(useWeeklyPlanStore.getState().selectedDay).toBe('20261201');
  });

  it('Ronda 4c: un día pasado no se cierra: stepper activo, pendiente en rojo, sin "Cerrado"', async () => {
    const user = userEvent.setup();
    vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0)); // miércoles 2 dic: el lunes ya pasó
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1750)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const cell = screen.getByTestId(`cell-${MON}-SAN_LUIS_POTOSI`);
    expect(within(cell).getByText('⚠ 70 tar')).toBeInTheDocument();
    expect(screen.queryByText('Cerrado')).not.toBeInTheDocument();
    expect(screen.queryByText('Embarcado')).not.toBeInTheDocument();
    await user.click(within(cell).getByRole('button', { name: 'Agregar camión San Luis Potosí LUN 30' }));
    expect(within(cell).getByText('⚠ 14 tar')).toBeInTheDocument();
  });

  it('barra de cubierto: roja bajo 100 %, verde (emerald) al 100 %', async () => {
    const user = userEvent.setup();
    // lunes 70 tar (1,750 pzs) → 1 camión = 80 %; martes 56 tar (1,400 pzs) → 1 camión = 100 %
    usePlanStore.setState({
      ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1750)], '20261201': [o(SLP_PART, SLP, 1400)] },
    });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    const mon = screen.getByTestId(`cell-${MON}-SAN_LUIS_POTOSI`);
    const tue = screen.getByTestId('cell-20261201-SAN_LUIS_POTOSI');
    await user.click(within(mon).getByRole('button', { name: /Agregar camión/ }));
    await user.click(within(tue).getByRole('button', { name: /Agregar camión/ }));
    expect(within(mon).getByTestId('cover-bar-fill').className).toMatch(/bg-red-/);
    expect(within(tue).getByTestId('cover-bar-fill').className).toMatch(/bg-emerald-/);
  });

  it('semana anterior: totales como la semana actual ("Faltan N camiones" en rojo), sin "Embarcado"', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      'tlp.weeklyPlan.2026-11-23',
      JSON.stringify({ version: 1, weekKey: '2026-11-23', days: ['20261123', '20261124', '20261125', '20261126', '20261127', '20261128'], trucks: [], moves: [] }),
    );
    usePlanStore.setState({ ediDemandByDate: { '20261123': [o(SLP_PART, SLP, 1750)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Semana anterior' }));
    const totals = screen.getByTestId('weekly-totals');
    expect(within(totals).getByText('70 tar')).toBeInTheDocument();
    expect(within(totals).getByText('Faltan 2 camiones')).toBeInTheDocument();
    expect(within(totals).getByText('70 tar').className).toMatch(/red/);
    expect(screen.queryByText('Embarcado')).not.toBeInTheDocument();
  });
});

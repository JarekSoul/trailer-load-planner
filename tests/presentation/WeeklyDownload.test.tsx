import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import {
  exportGmDailyPlanWorkbookBlob,
  getSavedGmPlan,
  loadAuditLog,
  saveDownloadedGmPlan,
  saveGmCodeList,
  type EdiOrder,
  type GmDailyPlanInput,
  type GmDailyPlanRow,
} from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

vi.mock('@infrastructure/index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@infrastructure/index')>();
  return { ...actual, exportGmDailyPlanWorkbookBlob: vi.fn() };
});

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const THU = '20261203';
const SLP = 'GM SAN LUIS P';
const SLP_PART = '26456296';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}

const exportMock = vi.mocked(exportGmDailyPlanWorkbookBlob);
const initialWeekly = useWeeklyPlanStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0)); // lunes 30 nov 2026
  window.localStorage.clear();
  saveGmCodeList([{ easCode: 'E1', partCode: SLP_PART, lizhongCode: 'L1', destinationKey: SLP, realDestination: SLP }]);
  usePlanStore.setState({ ediDemandByDate: {} });
  useCatalogStore.setState({ parts: [], trailerTypes: DEFAULT_TRAILER_TYPES });
  useWeeklyPlanStore.setState(initialWeekly, true);
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  exportMock.mockReset();
  exportMock.mockImplementation(async (input: GmDailyPlanInput) => {
    const rows = input.orders.map(
      (ord, i) =>
        ({
          sn: i + 1,
          partCode: ord.partCode,
          gmDestination: ord.destinationId,
          pieces: ord.pieces,
          deliveryDate: input.deliveryDate,
        }) as GmDailyPlanRow,
    );
    return { blob: new Blob(['x']), rows, missingCodes: [], nextCounters: { ...input.counters, GMS: input.counters.GMS + 1 } };
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function dayRow(day: string): HTMLElement {
  return screen.getByTestId(`cell-${day}-SAN_LUIS_POTOSI`).closest('tr')!;
}

describe('Descargar el plan de un día desde el planeador', () => {
  it('descargar el miércoles usa las órdenes de sus camiones y deliveryDate 2026-12-02; queda "Descargado" sin bloquear', async () => {
    const user = userEvent.setup();
    const onNotify = vi.fn();
    usePlanStore.setState({ ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={onNotify} />);

    const wed = dayRow(WED);
    expect(within(wed).queryByText(/^Descargado /)).not.toBeInTheDocument();
    await user.click(within(wed).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' }));

    await waitFor(() => expect(exportMock).toHaveBeenCalledTimes(1));
    const input = exportMock.mock.calls[0]![0];
    expect(input.deliveryDate).toBe('2026-12-02');
    expect(input.orders).toEqual([
      expect.objectContaining({ partCode: SLP_PART, pieces: 1400 }),
    ]);
    expect(input.counters).toEqual({ GMS: 1, GMP: 1, GMM: 1, GMU: 1 });
    expect(input.gmCodes).toHaveLength(1);

    await waitFor(() => expect(within(dayRow(WED)).getByText(/^Descargado /)).toBeInTheDocument());
    expect(getSavedGmPlan('2026-12-02')?.downloads).toBe(1);
    // Ronda 4c: nada se bloquea; se puede volver a descargar y seguir cambiando camiones.
    expect(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' })).toBeEnabled();
    expect(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' })).toBeEnabled();
    expect(within(dayRow(WED)).queryByText('Embarcado')).not.toBeInTheDocument();
    expect(onNotify).toHaveBeenCalledWith('success', expect.stringContaining('2026-12-02'));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('avisa si un día anterior con camiones no se ha descargado y los folios siguen del último plan guardado', async () => {
    const user = userEvent.setup();
    const onNotify = vi.fn();
    // Plan guardado de una fecha anterior → los folios del miércoles salen de 'previous-day'.
    saveDownloadedGmPlan('2026-11-27', { GMS: 5, GMP: 1, GMM: 1, GMU: 1 }, { GMS: 8, GMP: 1, GMM: 1, GMU: 1 }, [
      { partCode: SLP_PART, gmDestination: SLP, pieces: 25 } as GmDailyPlanRow,
    ]);
    usePlanStore.setState({ ediDemandByDate: { [TUE]: [o(SLP_PART, SLP, 1400)], [WED]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={onNotify} />);

    await user.click(within(dayRow(TUE)).getByRole('button', { name: 'Agregar camión San Luis Potosí MAR 1' }));
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' }));

    await waitFor(() => expect(exportMock).toHaveBeenCalledTimes(1));
    expect(exportMock.mock.calls[0]![0].counters.GMS).toBe(8);
    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith(
        'info',
        'Ojo: el MAR 1 no se ha descargado; los folios siguen del último plan guardado',
      ),
    );
  });

  it('sin camiones el botón está deshabilitado; en semanas anteriores también se puede descargar (Ronda 4c)', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [MON]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    expect(within(dayRow(MON)).getByRole('button', { name: 'Descargar plan del LUN 30' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Semana anterior' }));
    expect(screen.getByRole('button', { name: 'Descargar plan del LUN 23' })).toBeDisabled();
  });

  it('volver a descargar un día después de cambiarlo actualiza SUS documentos (no los de otro día)', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 1400)], [THU]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    await user.click(within(dayRow(THU)).getByRole('button', { name: 'Agregar camión San Luis Potosí JUE 3' }));
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' }));
    await waitFor(() => expect(getSavedGmPlan('2026-12-02')?.downloads).toBe(1));
    expect(getSavedGmPlan('2026-12-03')).toBeNull();
    expect(within(dayRow(WED)).queryByText('Cambió después de descargar')).not.toBeInTheDocument();

    // Cambia el miércoles ya descargado: 16 tarimas (400 pzs) pasan al jueves.
    const truck = useWeeklyPlanStore.getState().plan.trucks.find((t) => t.day === WED)!;
    act(() => {
      useWeeklyPlanStore
        .getState()
        .move({ kind: 'line', truckId: truck.id, lineId: truck.lines[0]!.id, pallets: 16 }, { kind: 'pending', day: THU });
    });
    expect(within(dayRow(WED)).getByText('Cambió después de descargar')).toBeInTheDocument();
    expect(getSavedGmPlan('2026-12-02')!.rows[0]!.pieces).toBe(1400); // aún no se vuelve a descargar

    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' }));
    await waitFor(() => expect(getSavedGmPlan('2026-12-02')?.downloads).toBe(2));
    expect(exportMock.mock.calls[1]![0].deliveryDate).toBe('2026-12-02');
    expect(getSavedGmPlan('2026-12-02')!.rows.map((r) => r.pieces)).toEqual([1000]);
    expect(getSavedGmPlan('2026-12-03')).toBeNull();
    await waitFor(() => expect(within(dayRow(WED)).queryByText('Cambió después de descargar')).not.toBeInTheDocument());
    // Memoria de cambios: la nueva descarga dice que actualizó y guarda lo anterior.
    expect(loadAuditLog()).toContainEqual(
      expect.objectContaining({
        action: 'PLAN_GENERATED',
        summary: expect.stringContaining('Plan GM (2026-12-02) vuelto a descargar (documentos actualizados)'),
        before: expect.objectContaining({ rows: 1, pieces: 1400 }),
      }),
    );

    // Descargar el jueves no toca los documentos del miércoles.
    await user.click(within(dayRow(THU)).getByRole('button', { name: 'Descargar plan del JUE 3' }));
    await waitFor(() => expect(getSavedGmPlan('2026-12-03')?.downloads).toBe(1));
    expect(exportMock.mock.calls[2]![0].deliveryDate).toBe('2026-12-03');
    expect(getSavedGmPlan('2026-12-02')!.rows.map((r) => r.pieces)).toEqual([1000]);
    expect(getSavedGmPlan('2026-12-02')!.downloads).toBe(2);
  });

  it('el detalle del día también tiene "⬇ Descargar"', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'MIÉ 2' }));

    const detail = screen.getByTestId('day-detail');
    const btn = within(detail).getByRole('button', { name: 'Descargar plan del MIÉ 2' });
    expect(btn).toHaveTextContent('⬇ Descargar');
    await user.click(btn);
    await waitFor(() => expect(exportMock).toHaveBeenCalledTimes(1));
    expect(exportMock.mock.calls[0]![0].deliveryDate).toBe('2026-12-02');
  });

  it('descargar un día anterior después de uno posterior avisa que sus consecutivos podrían empalmarse', async () => {
    const user = userEvent.setup();
    const onNotify = vi.fn();
    usePlanStore.setState({ ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 1400)], [THU]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={onNotify} />);

    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    await user.click(within(dayRow(THU)).getByRole('button', { name: 'Agregar camión San Luis Potosí JUE 3' }));
    await user.click(within(dayRow(THU)).getByRole('button', { name: 'Descargar plan del JUE 3' }));
    await waitFor(() => expect(within(dayRow(THU)).getByText(/^Descargado /)).toBeInTheDocument());
    expect(onNotify).not.toHaveBeenCalledWith('info', expect.stringContaining('ya estaba generado'));

    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' }));
    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith(
        'info',
        'Ojo: el plan del JUE 3 ya estaba generado. Revisa que sus consecutivos no se empalmen.',
      ),
    );
  });

  it('la descarga deja una entrada PLAN_GENERATED en la bitácora con el rango de consecutivos', async () => {
    const user = userEvent.setup();
    usePlanStore.setState({ ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' }));

    await waitFor(() => expect(exportMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(loadAuditLog()).toContainEqual(
        expect.objectContaining({
          action: 'PLAN_GENERATED',
          summary: 'Plan GM (2026-12-02) generado, descargado y guardado: 1 filas · consecutivos GMS 1→1',
        }),
      ),
    );
  });

  it('un segundo clic mientras se genera el plan se ignora', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const base = exportMock.getMockImplementation()!;
    exportMock.mockImplementation(async (input) => {
      await gate;
      return base(input);
    });
    usePlanStore.setState({ ediDemandByDate: { [WED]: [o(SLP_PART, SLP, 1400)] } });
    render(<WeeklyPlannerPage onNotify={vi.fn()} />);
    await user.click(within(dayRow(WED)).getByRole('button', { name: 'Agregar camión San Luis Potosí MIÉ 2' }));
    const btn = within(dayRow(WED)).getByRole('button', { name: 'Descargar plan del MIÉ 2' });
    await user.click(btn);
    await user.click(btn);
    release();
    await waitFor(() => expect(within(dayRow(WED)).getByText(/^Descargado /)).toBeInTheDocument());
    expect(exportMock).toHaveBeenCalledTimes(1);
  });
});

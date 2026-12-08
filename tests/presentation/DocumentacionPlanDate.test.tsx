/**
 * Ronda 4c — descargar = documentos de ESE día: Documentación toma el ÚLTIMO plan descargado de
 * la fecha elegida; volver a descargar una fecha actualiza solo esa fecha.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentacionPage } from '@presentation/pages/DocumentacionPage';
import { getSavedGmPlan, saveDownloadedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';

const TODAY = '2026-12-01';
const TOMORROW = '2026-12-02';
const C0 = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };

const row = (invoiceNo: string, deliveryDate: string, pieces = 1400): GmDailyPlanRow => ({
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '1001171950', partCode: '26456296',
  lizhongCode: '10071-1775', pieces, deliveryDate, trailerQty: 1,
  gmDestination: 'GM SAN LUIS P', invoiceNo, truckGroupKey: 'SAN_LUIS_POTOSI',
});

describe('Documentación usa el último plan descargado de la fecha elegida', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0)); // martes 1 dic 2026
    window.localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('volver a descargar hoy reemplaza los datos de hoy; mañana conserva los suyos', async () => {
    // Primera descarga de hoy: 2 envíos.
    saveDownloadedGmPlan(TODAY, C0, { ...C0, GMP: 3 }, [row('GMP1', TODAY), row('GMP2', TODAY)]);
    // Mañana: 3 envíos.
    saveDownloadedGmPlan(TOMORROW, { ...C0, GMP: 3 }, { ...C0, GMP: 6 }, [row('GMP3', TOMORROW), row('GMP4', TOMORROW), row('GMP5', TOMORROW)]);
    // Hoy cambió y se volvió a descargar: 1 envío (mismo inicio de consecutivos).
    saveDownloadedGmPlan(TODAY, C0, { ...C0, GMP: 2 }, [row('GMP1', TODAY, 1000)]);
    expect(getSavedGmPlan(TODAY)!.downloads).toBe(2);
    expect(getSavedGmPlan(TOMORROW)!.rows).toHaveLength(3);

    const user = userEvent.setup();
    render(<DocumentacionPage onNotify={vi.fn()} />);
    const select = screen.getByLabelText('Plan para generar documentos:') as HTMLSelectElement;
    expect(select.value).toBe(TODAY);
    expect(screen.getByText(/^1 envío\(s\)/)).toBeInTheDocument();

    await user.selectOptions(select, TOMORROW);
    expect(screen.getByText(/^3 envío\(s\)/)).toBeInTheDocument();
  });
});

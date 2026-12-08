/**
 * Resumen del día: columna Acumulado (del EDI, editable).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DailySummaryPage } from '@presentation/pages/DailySummaryPage';
import { saveDownloadedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { todayYYYYMMDD } from '@infrastructure/edi/EdiCsvAdapter';
import { applyCumUpdates, loadDelfor830, saveDelfor830 } from '@infrastructure/edi/Delfor830';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';

const ymd = todayYYYYMMDD();
const ISO = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const row: GmDailyPlanRow = {
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '1001171950', partCode: '26456296',
  lizhongCode: '10071-1775', pieces: 1400, deliveryDate: '30/11/2026', trailerQty: 1,
  gmDestination: 'GM SAN LUIS P', invoiceNo: 'GMP1', truckGroupKey: 'SAN_LUIS_POTOSI',
};
const C0 = { GMS: 0, GMP: 0, GMM: 0, GMU: 0 };

describe('Resumen del día — Acumulado', () => {
  beforeEach(() => {
    window.localStorage.clear();
    saveDownloadedGmPlan(ISO, C0, { ...C0, GMP: 1 }, [row]);
  });

  it('toma el acumulado del EDI y se puede corregir a mano', async () => {
    saveDelfor830(
      applyCumUpdates([], [{ plant: '23773', partCode: '26456296', cumQty: 284829, cumDate: '2026-12-06' }]),
    );
    render(<DailySummaryPage onNotify={() => {}} />);
    const input = await screen.findByLabelText('Acumulado GM SAN LUIS P 26456296');
    expect(input).toHaveValue('284829');
    await userEvent.clear(input);
    await userEvent.type(input, '285000{Enter}');
    expect(loadDelfor830()[0]).toMatchObject({ cumQty: 285000, cumDate: '2026-12-06' });
    expect(screen.getByLabelText('Acumulado GM SAN LUIS P 26456296')).toHaveValue('285000');
  });

  it('sin EDI queda vacío (amarillo) y al capturarlo se guarda', async () => {
    render(<DailySummaryPage onNotify={() => {}} />);
    const input = await screen.findByLabelText('Acumulado GM SAN LUIS P 26456296');
    expect(input).toHaveValue('');
    await userEvent.type(input, '1000{Enter}');
    expect(loadDelfor830()[0]).toMatchObject({ plant: '23773', partCode: '26456296', cumQty: 1000, cumDate: ISO });
  });
});

/**
 * Documentación: cuadritos EAS · Salida · ASN · Prisma por envío (Prisma solo destinos de EEUU).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentacionPage } from '@presentation/pages/DocumentacionPage';
import { getDocChecks } from '@infrastructure/storage/DocChecksRepository';
import { saveDownloadedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { todayYYYYMMDD } from '@infrastructure/edi/EdiCsvAdapter';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';

const ymd = todayYYYYMMDD();
const ISO = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const row = (invoiceNo: string, gm: string, truck: string): GmDailyPlanRow => ({
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '1001171950', partCode: '26456296',
  lizhongCode: '10071-1775', pieces: 1400, deliveryDate: '30/11/2026', trailerQty: 1,
  gmDestination: gm, invoiceNo, truckGroupKey: truck,
});
const C0 = { GMS: 0, GMP: 0, GMM: 0, GMU: 0 };

describe('Documentación — cuadritos EAS / ASN / Prisma', () => {
  beforeEach(() => {
    window.localStorage.clear();
    saveDownloadedGmPlan(ISO, C0, { ...C0, GMM: 1, GMU: 1 }, [
      row('GMM1', 'GM SILAO', 'SIL#0'),
      row('GMU1', 'GM ARLINGTON', 'ARL#0'),
    ]);
  });

  it('México: EAS y ASN; Estados Unidos: EAS, ASN y Prisma', async () => {
    render(<DocumentacionPage onNotify={() => {}} />);
    const silao = await screen.findByTestId('dest-GM SILAO');
    expect(within(silao).getByLabelText('EAS GMM1')).toBeInTheDocument();
    expect(within(silao).getByLabelText('ASN GMM1')).toBeInTheDocument();
    expect(within(silao).queryByLabelText('Prisma GMM1')).toBeNull();
    const arl = screen.getByTestId('dest-GM ARLINGTON');
    await userEvent.click(within(arl).getByRole('button', { name: /GM ARLINGTON/ }));
    expect(within(arl).getByLabelText('Prisma GMU1')).toBeInTheDocument();
  });

  it('se marcan, se guardan y se pueden desmarcar', async () => {
    render(<DocumentacionPage onNotify={() => {}} />);
    const silao = await screen.findByTestId('dest-GM SILAO');
    const eas = within(silao).getByLabelText('EAS GMM1');
    await userEvent.click(eas);
    expect(eas).toBeChecked();
    expect(getDocChecks(ISO, 'GM SILAO').GMM1?.eas).toBe(true);
    await userEvent.click(eas);
    expect(eas).not.toBeChecked();
  });
});

describe('Documentación — cuadrito Salida (hoja de salida hecha por fuera)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    saveDownloadedGmPlan(ISO, C0, { ...C0, GMM: 1, GMU: 1 }, [
      row('GMM1', 'GM SILAO', 'SIL#0'),
      row('GMU1', 'GM ARLINGTON', 'ARL#0'),
    ]);
  });

  it('está en todos los destinos, entre EAS y ASN, y se guarda por envío', async () => {
    render(<DocumentacionPage onNotify={() => {}} />);
    const silao = await screen.findByTestId('dest-GM SILAO');
    const order = (box: HTMLElement, inv: string) =>
      within(within(box).getByTestId(`checks-row-${inv}`))
        .getAllByRole('checkbox')
        .map((c) => c.getAttribute('aria-label'));
    expect(order(silao, 'GMM1')).toEqual(['EAS GMM1', 'Salida GMM1', 'ASN GMM1']);
    const arl = screen.getByTestId('dest-GM ARLINGTON');
    await userEvent.click(within(arl).getByRole('button', { name: /GM ARLINGTON/ }));
    expect(order(arl, 'GMU1')).toEqual(['EAS GMU1', 'Salida GMU1', 'ASN GMU1', 'Prisma GMU1']);

    const salida = within(silao).getByLabelText('Salida GMM1');
    await userEvent.click(salida);
    expect(salida).toBeChecked();
    expect(getDocChecks(ISO, 'GM SILAO').GMM1?.salida).toBe(true);
    expect(getDocChecks(ISO, 'GM SILAO').GMM1?.eas).toBeUndefined();
  });
});

describe('Documentación — botón ASN con candado', () => {
  beforeEach(() => {
    window.localStorage.clear();
    saveDownloadedGmPlan(ISO, C0, { ...C0, GMM: 1 }, [row('GMM1', 'GM SILAO', 'SIL#0')]);
  });

  it('está bloqueado hasta bajar Etiquetas, PL, CI y BOL del envío y capturar la hora de salida', async () => {
    const { markDocDownloaded } = await import('@infrastructure/storage/DocDownloadsRepository');
    for (const t of ['etiquetas', 'pl', 'ci'] as const) markDocDownloaded(ISO, 'GM SILAO', t, 'GMM1');
    const { unmount } = render(<DocumentacionPage onNotify={() => {}} />);
    const btn = await screen.findByRole('button', { name: 'Descargar ASN GMM1' });
    expect(btn).toBeDisabled();
    unmount();
    markDocDownloaded(ISO, 'GM SILAO', 'bol', 'GMM1');
    render(<DocumentacionPage onNotify={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Descargar ASN GMM1' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Hora de salida ASN GMM1'), '1415');
    expect(screen.getByRole('button', { name: 'Descargar ASN GMM1' })).toBeEnabled();
  });
});

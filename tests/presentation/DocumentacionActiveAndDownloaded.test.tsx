/**
 * Documentación (visual): destinos activos del día iluminados y palomita de documentos descargados.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import JSZip from 'jszip';
import { DocumentacionPage } from '@presentation/pages/DocumentacionPage';
import { saveDocTemplate } from '@infrastructure/storage/DocTemplateRepository';
import { getDocDownloads } from '@infrastructure/storage/DocDownloadsRepository';
import * as dl from '@presentation/hooks/useExcelImport';
import { saveDownloadedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { todayYYYYMMDD } from '@infrastructure/edi/EdiCsvAdapter';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const ymd = todayYYYYMMDD();
const ISO = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

const row = (invoiceNo: string, gm: string, truck: string, part = '26456296'): GmDailyPlanRow => ({
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '1001171950', partCode: part,
  lizhongCode: '10071-1775', pieces: 1400, deliveryDate: '30/11/2026', trailerQty: 1,
  gmDestination: gm, invoiceNo, truckGroupKey: truck,
});
const C0 = { GMS: 0, GMP: 0, GMM: 0, GMU: 0 };

const slot = (dest: HTMLElement, label: RegExp) => within(dest).getByText(label).closest('div.rounded-lg') as HTMLElement;
const zipButton = (dest: HTMLElement) =>
  within(dest).getAllByRole('button', { name: /Todos llenos \(\.zip\)/ }).find((b) => b.tagName === 'BUTTON')!;

describe('Documentación — destinos activos y palomita de descargados', () => {
  beforeEach(() => {
    window.localStorage.clear();
    // Hoy: 2 camiones a San Luis y 1 a Silao
    saveDownloadedGmPlan(ISO, C0, { ...C0, GMP: 2, GMM: 1 }, [
      row('GMP1', 'GM SAN LUIS P', 'SLP#0'),
      row('GMP2', 'GM SAN LUIS P', 'SLP#1'),
      row('GMM1', 'GM SILAO', 'SIL#0'),
    ]);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  });

  it('ilumina los destinos con envíos en el plan y dice cuántos; los demás quedan apagados', async () => {
    render(<DocumentacionPage onNotify={vi.fn()} />);
    const slp = await screen.findByTestId('dest-GM SAN LUIS P');
    const silao = screen.getByTestId('dest-GM SILAO');
    const arl = screen.getByTestId('dest-GM ARLINGTON');
    expect(slp).toHaveAttribute('data-active', 'true');
    expect(within(slp).getByText(/2 envíos/)).toBeInTheDocument();
    expect(silao).toHaveAttribute('data-active', 'true');
    expect(within(silao).getByText(/1 envío(?!s)/)).toBeInTheDocument();
    expect(arl).toHaveAttribute('data-active', 'false');
    expect(within(arl).queryByText(/envío/)).toBeNull();
  });

  it('al generar un documento aparece la palomita en el tipo y en el destino; se puede bajar otra vez', async () => {
    saveDocTemplate('GM SILAO', 'bol', ab(fx('bol_template_silao.xlsx')), 'LZMX_BOL_Silao.xlsx');
    const spy = vi.spyOn(dl, 'downloadBytes').mockImplementation(() => {});
    const user = userEvent.setup();
    render(<DocumentacionPage onNotify={vi.fn()} />);
    const silao = await screen.findByTestId('dest-GM SILAO');
    expect(within(silao).queryByText(/Documentos descargados/)).toBeNull();
    const card = slot(silao, /Documento BOL/);
    await user.click(within(card).getByRole('button', { name: /Generar/ }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(await within(card).findByText(/✓ Descargado/)).toBeInTheDocument();
    expect(within(silao).getByText(/✓ Documentos descargados/)).toBeInTheDocument();
    expect(getDocDownloads(ISO, 'GM SILAO').bol?.GMM1?.count).toBe(1);
    // otra vez: se puede y sigue la palomita
    await user.click(within(card).getByRole('button', { name: /Generar/ }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(getDocDownloads(ISO, 'GM SILAO').bol?.GMM1?.count).toBe(2);
    expect(within(silao).getByText(/✓ Documentos descargados/)).toBeInTheDocument();
  });

  it('la palomita sobrevive a recargar y con varios envíos muestra el avance', async () => {
    saveDocTemplate('GM SAN LUIS P', 'bol', ab(fx('bol_template_silao.xlsx')), 'LZMX_BOL_SLP.xlsx');
    const spy = vi.spyOn(dl, 'downloadBytes').mockImplementation(() => {});
    const user = userEvent.setup();
    const first = render(<DocumentacionPage onNotify={vi.fn()} />);
    const slp = await screen.findByTestId('dest-GM SAN LUIS P');
    await user.click(within(slp).getByText('GM SAN LUIS P'));
    const card = slot(slp, /Documento BOL/);
    await user.click(within(card).getByRole('button', { name: /Generar/ }));
    const files = await within(card).findAllByRole('button', { name: /LZMX_BOL_\d+\.xlsx/ });
    expect(files).toHaveLength(2);
    await user.click(files[0]!);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(within(slp).getByText(/1 \/ 2 documentos descargados/)).toBeInTheDocument();
    first.unmount();
    render(<DocumentacionPage onNotify={vi.fn()} />);
    const again = await screen.findByTestId('dest-GM SAN LUIS P');
    expect(within(again).getByText(/1 \/ 2 documentos descargados/)).toBeInTheDocument();
  });

  it('el .zip marca todos sus documentos como descargados', async () => {
    saveDocTemplate('GM SILAO', 'bol', ab(fx('bol_template_silao.xlsx')), 'LZMX_BOL_Silao.xlsx');
    const zipSpy = vi.spyOn(dl, 'downloadBlob').mockImplementation(() => {});
    const user = userEvent.setup();
    render(<DocumentacionPage onNotify={vi.fn()} />);
    const silao = await screen.findByTestId('dest-GM SILAO');
    await user.click(zipButton(silao));
    await waitFor(() => expect(zipSpy).toHaveBeenCalled());
    const zip = await JSZip.loadAsync(await (zipSpy.mock.calls[0]![0] as Blob).arrayBuffer());
    expect(Object.keys(zip.files).some((n) => /BOL/.test(n))).toBe(true);
    expect(await within(silao).findByText(/✓ Documentos descargados/)).toBeInTheDocument();
  });
});

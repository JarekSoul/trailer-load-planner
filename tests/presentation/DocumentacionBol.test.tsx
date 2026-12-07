import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import JSZip from 'jszip';
import userEvent from '@testing-library/user-event';
import { DocumentacionPage } from '@presentation/pages/DocumentacionPage';
import { saveDocTemplate } from '@infrastructure/storage/DocTemplateRepository';
import { saveTrailerInfo } from '@infrastructure/storage/TrailerInfoRepository';
import * as dl from '@presentation/hooks/useExcelImport';
import { saveDownloadedGmPlan } from '@infrastructure/storage/GmPlanHistoryRepository';
import { todayYYYYMMDD } from '@infrastructure/edi/EdiCsvAdapter';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

const row = (invoiceNo: string, truck: string): GmDailyPlanRow => ({
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '1001171950', partCode: '26456296',
  lizhongCode: '10071-1775', pieces: 1400, deliveryDate: '30/11/2026', trailerQty: 1,
  gmDestination: 'GM SAN LUIS P', invoiceNo, truckGroupKey: truck,
});

describe('Documentación — BOL con 2 trailers', () => {
  beforeEach(() => {
    window.localStorage.clear();
    const ymd = todayYYYYMMDD();
    const iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
    saveDownloadedGmPlan(iso, { GMS: 0, GMP: 0, GMM: 0, GMU: 0 }, { GMS: 0, GMP: 2, GMM: 0, GMU: 0 }, [
      row('GMP261138', 'SLP#0'),
      row('GMP261139', 'SLP#1'),
    ]);
    saveDocTemplate('GM SAN LUIS P', 'bol', ab(fx('bol_template_silao.xlsx')), 'LZMX_BOL_GMPTemplate.xlsx');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  });

  it('Generar muestra un botón de descarga por trailer', async () => {
    const user = userEvent.setup();
    const notify = vi.fn();
    render(<DocumentacionPage onNotify={notify} />);
    await user.click(await screen.findByText('GM SAN LUIS P'));
    const caja = await screen.findByLabelText('Caja GMP261138');
    await user.type(caja, '6808');
    const card = caja.closest('div.rounded-lg') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: /Generar/ }));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(await within(card).findByText('LZMX_BOL_261138.xlsx')).toBeInTheDocument();
    expect(within(card).getByText('LZMX_BOL_261139.xlsx')).toBeInTheDocument();
  });

  it('template sin etiquetas: igual da una copia por trailer y avisa', async () => {
    saveDocTemplate('GM SAN LUIS P', 'bol', ab(fx('pl_template.xlsx')), 'LZMX_BOL_GMPTemplate.xlsx');
    const user = userEvent.setup();
    render(<DocumentacionPage onNotify={vi.fn()} />);
    await user.click(await screen.findByText('GM SAN LUIS P'));
    const caja = await screen.findByLabelText('Caja GMP261138');
    const card = caja.closest('div.rounded-lg') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: /Generar/ }));
    expect(await within(card).findByText('LZMX_BOL_261138.xlsx')).toBeInTheDocument();
    expect(within(card).getByText('LZMX_BOL_261139.xlsx')).toBeInTheDocument();
    expect(within(card).getByRole('alert')).toHaveTextContent('no tiene etiquetas');
  });

  it('Todos llenos (.zip): trae los documentos llenos de cada trailer y la lista de faltantes', async () => {
    saveDocTemplate('GM SAN LUIS P', 'ci', ab(fx('ci_template_slp.xlsx')), 'GMPTemplate CI.xlsx');
    saveDocTemplate('GM SAN LUIS P', 'etiquetas', ab(fx('label_template_slp.csv')), 'GMPTemplate Label.csv');
    saveTrailerInfo('GMP261138', { trailerNo: '8608', plateNo: '91AC5S', sealNo: 'YT133004' });
    const spy = vi.spyOn(dl, 'downloadBlob').mockImplementation(() => {});
    const user = userEvent.setup();
    const notify = vi.fn();
    render(<DocumentacionPage onNotify={notify} />);
    const zipBtn = (await screen.findAllByRole('button', { name: /Todos llenos \(\.zip\)/ })).find(
      (b) => b.tagName === 'BUTTON' && !(b as HTMLButtonElement).disabled,
    );
    await user.click(zipBtn!);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const [blob, name] = spy.mock.calls[0] as [Blob, string];
    expect(name).toMatch(/^documentos_GM_SAN_LUIS_P_\d{4}-\d{2}-\d{2}\.zip$/);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual([
      'DATOS_FALTANTES.txt',
      'GMP261138 CI.xlsx',
      'GMP261138 Label.csv',
      'GMP261139 CI.xlsx',
      'GMP261139 Label.csv',
      'LZMX_BOL_261138.xlsx',
      'LZMX_BOL_261139.xlsx',
    ]);
    const label = await zip.file('GMP261138 Label.csv')!.async('string');
    expect(label).toContain('Shipment ID,GMP261138');
    const faltantes = await zip.file('DATOS_FALTANTES.txt')!.async('string');
    expect(faltantes).toContain('LZMX_BOL_261139.xlsx: No. de caja · placas · No. de sello');
    // el 261138 sí trae caja/placas/sello (en esta prueba no hay lista de códigos: faltan pesos y precio)
    expect(faltantes).not.toMatch(/LZMX_BOL_261138\.xlsx: No\. de caja/);
    expect(faltantes).toContain('precio de 26456296');
    expect(notify.mock.calls.at(-1)?.[0]).toBe('error');
    spy.mockRestore();
  });
});

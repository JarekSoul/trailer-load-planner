// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { parseGmCodeListFile } from '@infrastructure/edi/GmCodeListAdapter';
import { parseGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { buildPackingLists, fillPackingListTemplate } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate, templateHasTags } from '@infrastructure/docs/TaggedTemplateFiller';
import { csvTemplateHasTags, fillCsvTemplate, parseCsv } from '@infrastructure/docs/CsvTemplateFiller';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const CODES = fx('code_list.xlsx');
const gmCodes = parseGmCodeListFile('Lista_de_codigos_CS_PZ_LZMX.xlsx', ab(CODES));
const labelSpecs = parseGmLabelSpecs(ab(CODES));

async function sheet(bytes: Uint8Array | Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  return wb.worksheets[0]!;
}
const row = (p: Partial<GmDailyPlanRow>): GmDailyPlanRow => ({
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '', partCode: '85124942', lizhongCode: '',
  pieces: 48, deliveryDate: '30/11/2026', trailerQty: 1, gmDestination: 'RAMOS (GM)', invoiceNo: 'GMM261150',
  truckGroupKey: 'RAMOS#0', ...p,
});
const docs = buildPackingLists({
  rows: [row({}), row({ sn: 2, partCode: '85124942', pieces: 96 }), row({ sn: 3, partCode: '86774812', pieces: 72 })],
  gmCodes, destination: 'RAMOS (GM)',
});
const doc = docs[0]!;
const opts = { shipDate: new Date(2026, 10, 30, 12), shipTime: '1200', labelSpecs, trailerInfo: { trailerNo: 'C1', plateNo: 'P1', sealNo: 'S1' } };

describe('templates Ramos (GMM)', () => {
  it('CI', async () => {
    expect(await templateHasTags(fx('ci_template_ramos.xlsx'))).toBe(true);
    const r = await fillTaggedTemplate(fx('ci_template_ramos.xlsx'), doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
    const ws = await sheet(r.bytes);
    expect(ws.getCell('B4').value).toBe('GMM261150');
    expect(ws.getCell('F19').value).toBe('3NZ20026');
    expect(ws.getCell('F20').value).toBe('3NZ20027');
    expect(ws.getCell('G21').value).toMatchObject({ formula: 'SUM(G19:G20)', result: 216 });
    expect(ws.getCell('L21').value).toMatchObject({ formula: 'SUM(L19:M20)', result: 30713.89 });
    expect(ws.getCell('A22').value).toBe('SAY US DOLLARS THIRTY THOUSAND SEVEN HUNDRED AND THIRTEEN AND EIGHTY-NINE CENTS ONLY');
  });
  it('Etiquetas', () => {
    const t = fx('label_template_ramos.csv');
    expect(csvTemplateHasTags(t)).toBe(true);
    const r = fillCsvTemplate(t, doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
    const rows = parseCsv(new TextDecoder().decode(r.bytes));
    expect(rows[1]!.slice(0, 2)).toEqual(['Shipment ID', 'GMM261150']);
    expect(rows[2]!.slice(0, 2)).toEqual(['Shipment Date', '20261130-1200']);
    expect(rows[17]!.slice(0, 10)).toEqual(['1', 'I', '85124942', 'Y', '3NZ20026', '', 'Pallet', '6', '24', '444']);
    expect(rows[18]!.slice(0, 10)).toEqual(['2', 'I', '86774812', 'Y', '3NZ20027', '', 'Pallet', '3', '24', '444']);
    expect(rows[18]![15]).toBe('CEVA');
  });
  it('BOL', async () => {
    const r = await fillTaggedTemplate(fx('bol_template_ramos.xlsx'), doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
  });
  it('PL', async () => {
    expect(await templateHasTags(fx('pl_template_ramos.xlsx'))).toBe(false);
    const r = await fillPackingListTemplate(fx('pl_template_ramos.xlsx'), doc, new Date(2026, 10, 30));
    const ws = await sheet(r.bytes);
    expect(ws.getCell('N5').value).toBe('GMM261150');
    expect(ws.getCell('C20').value).toBe('85124942 (10084-2190)');
    expect(ws.getCell('A21').value).toBe(3);
    expect(ws.getCell('I22').value).toMatchObject({ formula: 'SUMPRODUCT(A20:A21,I20:I21)', result: 216 });
    expect(ws.getCell('N22').value).toMatchObject({ formula: 'SUM(N20:N21)', result: 3996 });
  });
});

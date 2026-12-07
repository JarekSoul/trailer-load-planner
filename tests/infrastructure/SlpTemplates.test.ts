// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { parseGmCodeListFile } from '@infrastructure/edi/GmCodeListAdapter';
import { parseGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { buildPackingLists, fillPackingListTemplate } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate } from '@infrastructure/docs/TaggedTemplateFiller';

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
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '', partCode: '26456296', lizhongCode: '',
  pieces: 500, deliveryDate: '30/11/2026', trailerQty: 1, gmDestination: 'GM SAN LUIS P', invoiceNo: 'GMP261150',
  truckGroupKey: 'SLP#0', ...p,
});
// 2a parte sin datos de SLP en la hoja Etiquetas → sirve para probar la alarma del PO
const doc = buildPackingLists({
  rows: [row({}), row({ sn: 2, partCode: '86798911', pieces: 250 })],
  gmCodes, destination: 'GM SAN LUIS P',
})[0]!;
const opts = { shipDate: new Date(2026, 10, 30, 12), labelSpecs, trailerInfo: { trailerNo: 'C1', plateNo: 'P1', sealNo: 'S1' } };

describe('templates SLP (GMP)', () => {
  it('CI: PO por parte y subtotales de las 2 partes', async () => {
    const r = await fillTaggedTemplate(fx('ci_template_slp_po.xlsx'), doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual(['PO Number de 86798911']);
    const ws = await sheet(r.bytes);
    expect(ws.getCell('F19').value).toBe('3NZ2002M');
    expect(ws.getCell('G21').value).toMatchObject({ formula: 'SUM(G19:G20)', result: 750 });
    expect(ws.getCell('J21').value).toMatchObject({ formula: 'SUM(J19:J20)', result: 11660 });
    expect(ws.getCell('A22').value).toBe('SAY US DOLLARS SEVENTY-THREE THOUSAND THREE HUNDRED AND THIRTY-SEVEN AND FIFTY-SEVEN CENTS ONLY');
  });
  it('BOL: "=+A30" también se vuelve suma de tarimas', async () => {
    const r = await fillTaggedTemplate(fx('bol_template_slp.xlsx'), doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
    const ws = await sheet(r.bytes);
    expect(ws.getCell('P8').value).toBe('C1  PLATES: P1');
    expect(ws.getCell('A32').value).toMatchObject({ formula: 'SUM(A30:A31)', result: 30 });
    expect(ws.getCell('C32').value).toBe(750);
    expect(ws.getCell('F32').value).toBe(11660);
  });
  it('PL con mapeo fijo', async () => {
    const r = await fillPackingListTemplate(fx('pl_template_slp.xlsx'), doc, new Date(2026, 10, 30));
    const ws = await sheet(r.bytes);
    expect(ws.getCell('N5').value).toBe('GMP261150');
    expect(ws.getCell('L22').value).toMatchObject({ formula: 'SUM(L20:L21)', result: 11060 });
    expect(ws.getCell('N22').value).toMatchObject({ formula: 'SUM(N20:N21)', result: 11660 });
  });
});

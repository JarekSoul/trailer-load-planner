// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { parseGmCodeListFile } from '@infrastructure/edi/GmCodeListAdapter';
import { parseGmLabelSpecs, type GmLabelSpec } from '@infrastructure/edi/GmLabelSpecs';
import { buildPackingLists } from '@infrastructure/docs/PackingListGenerator';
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
  sn: 1, customer: 'GM LLC', easCustomerCode: 'PT000118', easCode: '', partCode: '84570309', lizhongCode: '',
  pieces: 600, deliveryDate: '23/11/2026', trailerQty: 1, gmDestination: 'GM ARLINGTON', invoiceNo: 'GMU261130',
  truckGroupKey: 'ARLINGTON#0', ...p,
});
// 2 veces la misma parte en renglones distintos de plan → se juntan; se usa una 2a fila igual para tener 2 partes
const docs = buildPackingLists({ rows: [row({})], gmCodes, destination: 'GM ARLINGTON' });
const one = docs[0]!;
const doc = { ...one, lines: [one.lines[0]!, { ...one.lines[0]!, pieces: 24, pallets: 1, netKg: 400, grossKg: 444, amount: 24 * 179.000066 }] };
const opts = { shipDate: new Date(2026, 10, 23, 12), shipTime: '1100', labelSpecs, trailerInfo: { trailerNo: '13502', plateNo: '65AV6G', sealNo: 'YT133033' } };

describe('templates Arlington (GMU)', () => {
  it('CI: una fila de datos que se repite, subtotales y letra', async () => {
    const tpl = fx('ci_template_arlington.xlsx');
    expect(await templateHasTags(tpl)).toBe(true);
    const r = await fillTaggedTemplate(tpl, doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
    const ws = await sheet(r.bytes);
    expect(ws.getCell('B4').value).toBe('GMU261130');
    expect(ws.getCell('B17').value).toBe(84570309);
    expect(ws.getCell('F17').value).toBe('43R2001P');
    expect(ws.getCell('I17').value).toBe(10000);
    expect(ws.getCell('J17').value).toBe(11100);
    expect(ws.getCell('A19').value).toBe('SUBTOTAL');
    expect(ws.getCell('G19').value).toMatchObject({ formula: 'SUM(G17:G18)', result: 624 });
    expect(ws.getCell('J19').value).toMatchObject({ formula: 'SUM(J17:J18)', result: 11544 });
    expect(ws.getCell('A20').value).toMatch(/^SAY US DOLLARS ONE HUNDRED AND ELEVEN THOUSAND SIX HUNDRED AND NINETY-SIX AND FOUR CENTS ONLY$/);
  });
  it('PL: tarimas, descripción, pesos y total de piezas reales', async () => {
    const r = await fillTaggedTemplate(fx('pl_template_arlington.xlsx'), doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
    const ws = await sheet(r.bytes);
    expect(ws.getCell('N5').value).toBe('GMU261130');
    expect(ws.getCell('A21').value).toBe(25);
    expect(ws.getCell('C21').value).toBe('84570309 (10137-2090)');
    expect(ws.getCell('I21').value).toBe(24);
    expect(ws.getCell('N21').value).toBe(11100);
    expect(ws.getCell('A23').value).toBe('EN TOTAL');
    expect(ws.getCell('I23').value).toBe(624);
    expect(ws.getCell('N23').value).toMatchObject({ formula: 'SUM(N21:N22)', result: 11544 });
  });
  it('BOL: datos del trailer y totales', async () => {
    const r = await fillTaggedTemplate(fx('bol_template_arlington.xlsx'), doc, new Date(), opts);
    expect(r.unknownTags).toEqual([]);
    expect(r.missing).toEqual([]);
    const ws = await sheet(r.bytes);
    expect(ws.getCell('P8').value).toBe('13502 / PLATES: 65AV6G');
    expect(ws.getCell('P9').value).toBe('YT133033');
    expect(ws.getCell('H24').value).toBe(26);
    expect(ws.getCell('A30').value).toBe(25);
    expect(ws.getCell('J30').value).toBe('84570309 (10137-2090)');
    expect(ws.getCell('A32').value).toMatchObject({ formula: 'SUM(A30:A31)', result: 26 });
    expect(ws.getCell('C32').value).toBe(624);
    expect(ws.getCell('F32').value).toBe(11544);
  });
  it('Etiquetas: Line_1 y Line_2 por parte desde la hoja; si faltan, alarma', () => {
    const tpl = fx('label_template_arlington.csv');
    expect(csvTemplateHasTags(tpl)).toBe(true);
    const sinColumnas = fillCsvTemplate(tpl, doc, new Date(), opts);
    expect(sinColumnas.unknownTags).toEqual([]);
    expect(sinColumnas.missing).toEqual(['Label_Print_Line_1 de 84570309', 'Label_Print_Line_2 de 84570309']);
    const conColumnas: GmLabelSpec[] = labelSpecs.map((s) =>
      s.partCode === '84570309' && /ARLINGTON/.test(s.destination)
        ? { ...s, values: { ...s.values, Label_Print_Line_1: 'HG7013AB', Label_Print_Line_2: 'AR VAA' } }
        : s,
    );
    const r = fillCsvTemplate(tpl, doc, new Date(), { ...opts, labelSpecs: conColumnas });
    expect(r.missing).toEqual([]);
    const rows = parseCsv(new TextDecoder().decode(r.bytes));
    expect(rows[1]!.slice(0, 2)).toEqual(['Shipment ID', 'GMU261130']);
    expect(rows[2]!.slice(0, 2)).toEqual(['Shipment Date', '20261123-1100']);
    expect(rows[17]!.slice(0, 22)).toEqual([
      '1', 'I', '84570309', 'Y', '43R2001P', '', 'Pallet', '25', '24', '444', '', '', '', '', '',
      'HG7013AB', 'AR VAA', '81TIRWHL', '', 'XXXXXXXST0GG', '', 'WHEEL-FRT & RR',
    ]);
    expect(rows[18]![0]).toBe('2');
    expect(rows).toHaveLength(19);
  });
});

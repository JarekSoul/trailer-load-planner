// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { parseGmCodeListFile } from '@infrastructure/edi/GmCodeListAdapter';
import { parseGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { buildPackingLists } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate } from '@infrastructure/docs/TaggedTemplateFiller';
import { fillCsvTemplate, parseCsv } from '@infrastructure/docs/CsvTemplateFiller';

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
const row: GmDailyPlanRow = {
  sn: 1, customer: 'GM LLC', easCustomerCode: 'PT000118', easCode: '', partCode: '42912322', lizhongCode: '',
  pieces: 36, deliveryDate: '25/11/2026', trailerQty: 1, gmDestination: 'GM SPRINGHILL', invoiceNo: 'GMU261133',
  truckGroupKey: 'SPRINGHILL#0',
};
const doc = buildPackingLists({ rows: [row], gmCodes, destination: 'GM SPRINGHILL' })[0]!;
const opts = { shipDate: new Date(2026, 10, 25, 12), shipTime: '0900', labelSpecs, trailerInfo: { trailerNo: '479', plateNo: '85BF9A', sealNo: 'YT133024' } };
const v = (c: ExcelJS.CellValue) => (c && typeof c === 'object' && 'result' in c ? c.result : c);

describe('templates Springhill (GMU)', () => {
  it('los 3 de Excel se llenan sin etiquetas desconocidas ni faltantes', async () => {
    const out: Record<string, unknown> = {};
    for (const [name, refs] of [
      ['ci_template_springhill.xlsx', ['B4', 'B17', 'C17', 'F17', 'G17', 'I17', 'J17', 'K17', 'G18', 'J18', 'L18', 'A19']],
      ['pl_template_springhill.xlsx', ['N5', 'A21', 'C21', 'I21', 'L21', 'N21', 'I22', 'N22']],
      ['bol_template_springhill.xlsx', ['P2', 'P8', 'P9', 'H24', 'K24', 'A30', 'C30', 'F30', 'J30', 'A31', 'C31', 'F31']],
    ] as const) {
      const r = await fillTaggedTemplate(fx(name), doc, new Date(), opts);
      expect([name, r.unknownTags, r.missing]).toEqual([name, [], []]);
      const ws = await sheet(r.bytes);
      for (const ref of refs) out[`${name.split('_')[0]} ${ref}`] = v(ws.getCell(ref).value);
    }
    expect(out).toMatchObject({
      'ci B4': 'GMU261133', 'ci F17': '43R2000M', 'ci G17': 36, 'ci G18': 36, 'ci J18': 780,
      'ci A19': 'SAY US DOLLARS EIGHT THOUSAND FIVE HUNDRED AND FIFTY-SEVEN AND NINETY-TWO CENTS ONLY',
      'pl N5': 'GMU261133', 'pl A21': 2, 'pl C21': '42912322 (10094-22100)', 'pl I21': 18, 'pl I22': 36, 'pl N22': 780,
      'bol P8': '479  /  PLATES: 85BF9A', 'bol P9': 'YT133024', 'bol H24': 2, 'bol A31': 2, 'bol C31': 36, 'bol F31': 780,
    });
  });
  it('etiqueta: STD 18 de Springhill', () => {
    const r = fillCsvTemplate(fx('label_template_springhill.csv'), doc, new Date(), opts);
    expect([r.unknownTags, r.missing]).toEqual([[], []]);
    const rows = parseCsv(new TextDecoder().decode(r.bytes));
    expect(rows[1]!.slice(0, 2)).toEqual(['Shipment ID', 'GMU261133']);
    expect(rows[2]!.slice(0, 2)).toEqual(['Shipment Date', '20261125-0900']);
    expect(rows[17]!.slice(0, 22).join('|')).toBe(
      '1|I|42912322|Y|43R2000M||Pallet|2|18|400|||||||40 70XVAA|CLIRDTIR||XXXXXXXVAA||WHEEL ASM-FRT &',
    );
  });
});

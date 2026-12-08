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
  sn: 1, customer: 'GM LLC', easCustomerCode: 'PT000118', easCode: '', partCode: '86819032', lizhongCode: '',
  pieces: 144, deliveryDate: '25/11/2026', trailerQty: 1, gmDestination: 'GM FACTORY ZERO', invoiceNo: 'GMU261134',
  truckGroupKey: 'FACTORYZERO#0',
};
const doc = buildPackingLists({ rows: [row], gmCodes, destination: 'GM FACTORY ZERO' })[0]!;
const opts = { shipDate: new Date(2026, 10, 25, 12), shipTime: '0900', labelSpecs, trailerInfo: { trailerNo: '479', plateNo: '85BF9A', sealNo: 'YT133024' } };
const v = (c: ExcelJS.CellValue) => (c && typeof c === 'object' && 'result' in c ? c.result : c);

describe('templates Factory Zero (GMU)', () => {
  it('los 3 de Excel se llenan sin etiquetas desconocidas ni faltantes', async () => {
    const out: Record<string, unknown> = {};
    for (const [name, refs] of [
      ['ci_template_factoryzero.xlsx', ['B4', 'N4', 'B17', 'C17', 'F17', 'G17', 'H17', 'J17', 'K17', 'L17', 'H18', 'K18', 'M18', 'A19']],
      ['pl_template_factoryzero.xlsx', ['N5', 'A21', 'C21', 'I21', 'L21', 'N21', 'I22', 'N22']],
      ['bol_template_factoryzero.xlsx', ['P2', 'P8', 'P9', 'H24', 'K24', 'A30', 'C30', 'F30', 'J30', 'A31', 'C31', 'F31']],
    ] as const) {
      const r = await fillTaggedTemplate(fx(name), doc, new Date(), opts);
      expect([name, r.unknownTags, r.missing]).toEqual([name, [], []]);
      const ws = await sheet(r.bytes);
      for (const ref of refs) out[`${name.split('_')[0]} ${ref}`] = v(ws.getCell(ref).value);
    }
    expect(out).toMatchObject({
      'ci B4': 'GMU261134', 'ci F17': '10101-22x9.0 inch', 'ci G17': '43R20001', 'ci H17': 144, 'ci K18': 1680,
      'ci A19': 'SAY US DOLLARS THIRTY-FOUR THOUSAND THREE HUNDRED AND SIXTY-EIGHT AND EIGHT CENTS ONLY',
      'pl A21': 6, 'pl C21': '86819032 (WHEEL-10101-22X9.0inch)', 'pl I21': 24, 'pl I22': 144, 'pl N22': 1680,
      'bol H24': 6, 'bol J30': '86819032 (10101-2290)', 'bol A31': 6, 'bol C31': 144, 'bol F31': 1680,
    });
  });
  it('etiqueta: STD 24 (regla) y peso por tarima', () => {
    const r = fillCsvTemplate(fx('label_template_factoryzero.csv'), doc, new Date(), opts);
    expect([r.unknownTags, r.missing]).toEqual([[], []]);
    const rows = parseCsv(new TextDecoder().decode(r.bytes));
    expect(rows[1]!.slice(0, 2)).toEqual(['Shipment ID', 'GMU261134']);
    expect(rows[17]!.slice(0, 22).join('|')).toBe(
      '1|I|86819032|Y|43R20001||Pallet|6|24|280||||||FZ|DH AGW|VAA||XXXXXXXENGCH||WHEEL ASM-FRT &',
    );
    expect(rows).toHaveLength(18);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { PackingListDoc } from '@infrastructure/docs/PackingListGenerator';
import { fillPackingListTemplate, shownPiecesPerPallet } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate } from '@infrastructure/docs/TaggedTemplateFiller';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
async function sheet(bytes: Uint8Array | Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  return wb.worksheets[0]!;
}
const v = (c: ExcelJS.CellValue) => (c && typeof c === 'object' && 'result' in c ? c.result : c);
// Como el GMU261128 real: 5 piezas en una tarima (estándar 32)
const doc: PackingListDoc = {
  invoiceNo: 'GMU261128',
  destinations: ['GM AUBURN HILLS'],
  missingData: [],
  lines: [{
    gmDestination: 'GM AUBURN HILLS', partCode: '86798910', easCode: '1001182406', lizhongCode: '10095-1885',
    pieces: 5, pallets: 1, piecesPerPallet: 32, netKg: 70, grossKg: 75, unitPrice: 200.5811, amount: 1002.91,
  }],
};
const opts = { shipDate: new Date(2026, 10, 23, 12), trailerInfo: { trailerNo: '1050', plateNo: '45AJ1M', sealNo: 'S1' } };

describe('templates Auburn (GMU, sin etiquetas)', () => {
  it('piezas por tarima: una sola tarima incompleta lleva las piezas reales', () => {
    expect(shownPiecesPerPallet(doc.lines[0]!)).toBe(5);
    expect(shownPiecesPerPallet({ pieces: 30, pallets: 2, piecesPerPallet: 24 })).toBe(24);
  });

  it('CI, PL y BOL se llenan', async () => {
    const out: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const [name, refs] of [
      ['ci_template_auburn.xlsx', ['B4', 'B17', 'C17', 'G17', 'I17', 'J17', 'K17', 'G18', 'J18', 'L18', 'A19']],
      ['pl_template_auburn.xlsx', ['N5', 'A21', 'C21', 'I21', 'L21', 'N21', 'I22', 'N22']],
      ['bol_template_auburn.xlsx', ['P2', 'P8', 'P9', 'H24', 'K24', 'A30', 'C30', 'F30', 'J30', 'A31', 'C31', 'F31']],
    ] as const) {
      const r = await fillTaggedTemplate(fx(name), doc, new Date(), opts);
      expect([name, r.unknownTags]).toEqual([name, []]);
      missing.push(...r.missing);
      const ws = await sheet(r.bytes);
      for (const ref of refs) out[`${name.split('_')[0]} ${ref}`] = v(ws.getCell(ref).value);
    }
    // sin hoja Etiquetas para Auburn el PO sale vacío y avisa
    expect(missing).toEqual(['PO Number de 86798910']);
    expect(out).toMatchObject({
      'ci B4': 'GMU261128', 'ci G17': 5, 'ci I17': 70, 'ci J17': 75, 'ci G18': 5, 'ci J18': 75,
      'ci A19': 'SAY US DOLLARS ONE THOUSAND AND TWO AND NINETY-ONE CENTS ONLY',
      'pl A21': 1, 'pl C21': '86798910 (10095-1885)', 'pl I21': 5, 'pl I22': 5, 'pl N22': 75,
      'bol P8': '1050 / PLATES 45AJ1M', 'bol H24': 1, 'bol K24': 75, 'bol A30': 1, 'bol C30': 5, 'bol F30': 75,
      'bol J30': '86798910 (10095-1885)', 'bol A31': 1, 'bol C31': 5, 'bol F31': 75,
    });
  });

  it('PL con mapeo fijo (sin etiquetas) también pone las piezas reales', async () => {
    const r = await fillPackingListTemplate(fx('pl_template_ramos.xlsx'), doc, new Date(2026, 10, 23));
    const ws = await sheet(r.bytes);
    expect(ws.getCell('I20').value).toBe(5);
  });
});

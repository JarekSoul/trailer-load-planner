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

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const TPL = fx('ci_template_silao.xlsx');
const EX = fx('ci_example_silao.xlsx');
const CODES = fx('code_list.xlsx');

async function sheet(bytes: Uint8Array | Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('sin hoja');
  return ws;
}
const val = (v: ExcelJS.CellValue) => (v && typeof v === 'object' && 'formula' in v ? { f: v.formula } : v);

const row = (p: Partial<GmDailyPlanRow>): GmDailyPlanRow => ({
  sn: 1,
  customer: 'GMM',
  easCustomerCode: 'PT000118',
  easCode: '',
  partCode: '85703656',
  lizhongCode: '',
  pieces: 528,
  deliveryDate: '27/11/2026',
  trailerQty: 1,
  gmDestination: 'GM SILAO',
  invoiceNo: 'GMS261123',
  truckGroupKey: 'SILAO#0',
  ...p,
});

describe('CI Silao (template GMS) con la lista de códigos real', () => {
  const gmCodes = parseGmCodeListFile('Lista_de_codigos_CS_PZ_LZMX.xlsx', ab(CODES));
  const labelSpecs = parseGmLabelSpecs(ab(CODES));

  it('sale igual que el GMS261123 real', async () => {
    const docs = buildPackingLists({ rows: [row({})], gmCodes, destination: 'GM SILAO' });
    expect(docs).toHaveLength(1);
    const doc = docs[0]!;
    const { bytes, unknownTags, missing } = await fillTaggedTemplate(TPL, doc, new Date(2026, 10, 30), {
      shipDate: new Date(2026, 10, 27, 12),
      labelSpecs,
    });
    expect(unknownTags).toEqual([]);
    expect(missing).toEqual([]);
    const ws = await sheet(bytes);
    const ex = await sheet(EX);
    for (const ref of ['B4', 'A19', 'B19', 'C19', 'D19', 'F19', 'G19', 'H19', 'I19', 'J19', 'A20', 'H20', 'A21', 'A23', 'J25']) {
      expect([ref, val(ws.getCell(ref).value)]).toEqual([ref, val(ex.getCell(ref).value)]);
    }
    expect((ws.getCell('M4').value as Date).toISOString().slice(0, 10)).toBe('2026-11-27');
    expect(ws.getCell('M4').numFmt).toBe(ex.getCell('M4').numFmt);
    expect(ws.getCell('K19').value).toBeCloseTo(Number(ex.getCell('K19').value), 6);
    expect(ws.getCell('K19').numFmt).toBe(ex.getCell('K19').numFmt);
    // importe y subtotales (antes fórmulas en el template, ahora etiquetas)
    expect(ws.getCell('L19').value).toBeCloseTo(94787.13, 2);
    expect(ws.getCell('G20').value).toBe(528);
    expect(ws.getCell('I20').value).toBe(11000);
    expect(ws.getCell('J20').value).toBe(11880);
    expect(ws.getCell('L20').value).toBeCloseTo(94787.13, 2);
    expect(ws.getCell('L20').numFmt).toBe(ex.getCell('L20').numFmt);
  });

  it('2 partes: el total con letra fijo del template se recalcula', async () => {
    const docs = buildPackingLists({
      rows: [row({}), row({ partCode: '86798911', pieces: 1024 })],
      gmCodes,
      destination: 'GM SILAO',
    });
    const { bytes } = await fillTaggedTemplate(TPL, docs[0]!, new Date(2026, 10, 30), { labelSpecs });
    const ws = await sheet(bytes);
    expect(ws.getCell('B20').value).toBe(86798911);
    expect(ws.getCell('F20').value).toBe('3NZ20028');
    expect(ws.getCell('G20').value).toBe(1024);
    expect(ws.getCell('A21').value).toBe('SUBTOTAL');
    expect(ws.getCell('G21').value).toBe(1552);
    expect(ws.getCell('L21').value).toBeCloseTo(217564.46, 2);
    // 528 × 179.52107404 + 1024 × 119.8997401 = 217,564.46
    expect(ws.getCell('A22').value).toBe(
      'SAY US DOLLARS TWO HUNDRED AND SEVENTEEN THOUSAND FIVE HUNDRED AND SIXTY-FOUR AND FORTY-SIX CENTS ONLY',
    );
  });

  it('Ramos 3 partes (como el GMM261108): renglones, subtotales y letra', async () => {
    const mk = (partCode: string, easCode: string, pieces: number, netKg: number, grossKg: number, unitPrice: number) => ({
      partCode, easCode, lizhongCode: '', pieces, pallets: null, piecesPerPallet: null, netKg, grossKg, unitPrice,
      amount: pieces * unitPrice, gmDestination: 'RAMOS (GM)',
    });
    const doc = {
      invoiceNo: 'GMM261108',
      destinations: ['RAMOS (GM)'],
      missingData: [],
      lines: [
        mk('85124942', '1001210190', 48, 800, 888, 136.451121),
        mk('85124940', '1001210191', 120, 2000, 2220, 132.469177),
        mk('86774811', '1001210208', 504, 8400, 9324, 180.340513),
      ],
    };
    const { bytes, missing } = await fillTaggedTemplate(TPL, doc, new Date(2026, 10, 30), { labelSpecs });
    const ws = await sheet(bytes);
    const ex = await sheet(fx('ci_example_ramos.xlsx'));
    for (const r of [19, 20, 21]) for (const c of ['A', 'B', 'C', 'G', 'I', 'J']) {
      const ref = `${c}${r}`;
      expect([ref, ws.getCell(ref).value]).toEqual([ref, Number(ex.getCell(ref).value)]);
    }
    expect(ws.getCell('F19').value).toBe('3NZ20026');
    expect(ws.getCell('F20').value).toBe('3NZ20025');
    // 86774811 no está en la hoja Etiquetas del fixture (en el real: 3NZ20023) → alarma
    expect(ws.getCell('F21').value ?? null).toBeNull();
    expect(missing).toEqual(['PO Number de 86774811']);
    expect(ws.getCell('A22').value).toBe('SUBTOTAL');
    expect(ws.getCell('G22').value).toBe(672);
    expect(ws.getCell('I22').value).toBe(11200);
    expect(ws.getCell('J22').value).toBe(12432);
    const total = 48 * 136.451121 + 120 * 132.469177 + 504 * 180.340513;
    expect(ws.getCell('L22').value).toBeCloseTo(total, 2);
    // El GMM261108 real dice 106,787.92 porque su L22 = SUM(L20:M21) se salta la primera parte
    expect(ws.getCell('A23').value).toBe(
      'SAY US DOLLARS ONE HUNDRED AND THIRTEEN THOUSAND THREE HUNDRED AND THIRTY-SEVEN AND FIFTY-SEVEN CENTS ONLY',
    );
    expect(ws.getCell('A25').value).toBe(ex.getCell('A25').value);
    expect(ws.getCell('J27').value).toBe(ex.getCell('J27').value);
  });

  it('alarma: parte sin precio ni pesos → lista lo faltante, el documento sale igual', async () => {
    const doc = {
      invoiceNo: 'GMS261199',
      destinations: ['GM SILAO'],
      missingData: [],
      lines: [{
        partCode: '99999999', easCode: '', lizhongCode: '', pieces: 100, pallets: null, piecesPerPallet: null,
        netKg: null, grossKg: null, unitPrice: null, amount: null, gmDestination: 'GM SILAO',
      }],
    };
    const { bytes, missing } = await fillTaggedTemplate(TPL, doc, new Date(2026, 10, 30), { labelSpecs });
    expect(bytes.length).toBeGreaterThan(0);
    expect(missing).toEqual(expect.arrayContaining([
      'código EAS de 99999999',
      'PO Number de 99999999',
      'peso neto de 99999999',
      'peso bruto de 99999999',
      'precio de 99999999',
      'importe (falta precio) de 99999999',
      'total con letra (falta precio)',
    ]));
  });

  it('template con fórmulas SUM(G19:G19) en el subtotal: se estiran a todas las partes', async () => {
    const docs = buildPackingLists({
      rows: [row({ partCode: '86798910', pieces: 512 }), row({ partCode: '86798911', pieces: 512 })],
      gmCodes,
      destination: 'GM SILAO',
    });
    const { bytes } = await fillTaggedTemplate(fx('ci_template_silao_formulas.xlsx'), docs[0]!, new Date(2026, 10, 30), {
      labelSpecs,
    });
    const ws = await sheet(bytes);
    expect(ws.getCell('A21').value).toBe('SUBTOTAL');
    expect(ws.getCell('G21').value).toMatchObject({ formula: 'SUM(G19:G20)', result: 1024 });
    expect(ws.getCell('I21').value).toMatchObject({ formula: 'SUM(I19:I20)', result: 16000 });
    expect(ws.getCell('J21').value).toMatchObject({ formula: 'SUM(J19:J20)', result: 17280 });
    expect(ws.getCell('L21').value).toMatchObject({ formula: 'SUM(L19:M20)' });
    expect((ws.getCell('L21').value as { result: number }).result).toBeCloseTo(116992.46, 1);
    expect(ws.getCell('A22').value).toBe(
      'SAY US DOLLARS ONE HUNDRED AND SIXTEEN THOUSAND NINE HUNDRED AND NINETY-TWO AND FORTY-SEVEN CENTS ONLY',
    );
  });
});

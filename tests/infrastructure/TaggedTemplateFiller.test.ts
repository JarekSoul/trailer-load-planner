// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { PackingListDoc } from '@infrastructure/docs/PackingListGenerator';
import {
  amountToWordsUSD,
  fillTaggedTemplate,
  numberToEnglish,
  resolveTag,
  templateHasTags,
} from '@infrastructure/docs/TaggedTemplateFiller';

const CI_TPL = readFileSync(resolve(__dirname, '../fixtures/ci_template_slp.xlsx'));
const CI_EXAMPLE = readFileSync(resolve(__dirname, '../fixtures/ci_example_slp.xlsx'));
const PL_TPL = readFileSync(resolve(__dirname, '../fixtures/pl_template.xlsx'));

async function sheet(bytes: Uint8Array | Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('sin hoja');
  return ws;
}
const val = (v: ExcelJS.CellValue) =>
  v && typeof v === 'object' && 'formula' in v ? { f: v.formula, r: v.result } : v;

const line = {
  partCode: '26456296',
  easCode: '1001171950',
  lizhongCode: '10071-1775',
  pieces: 1400,
  pallets: 56,
  piecesPerPallet: 25,
  netKg: 16968,
  grossKg: 17528,
  unitPrice: 86.725268,
  amount: 121415.38,
};

describe('etiquetas', () => {
  it('reconoce las etiquetas del template CI', () => {
    expect(resolveTag('no. de envio')).toEqual({ kind: 'doc', field: 'invoiceNo' });
    expect(resolveTag('Fecha')).toEqual({ kind: 'doc', field: 'date' });
    expect(resolveTag('consecutivo')).toEqual({ kind: 'line', field: 'lineNo' });
    expect(resolveTag('no. de parte')).toEqual({ kind: 'line', field: 'partCode' });
    expect(resolveTag('codigo EAS')).toEqual({ kind: 'line', field: 'easCode' });
    expect(resolveTag('cantidad de pzas')).toEqual({ kind: 'line', field: 'pieces' });
    expect(resolveTag('peso neto por pallet')).toEqual({ kind: 'line', field: 'netKg' });
    expect(resolveTag('peso bruto por pallet')).toEqual({ kind: 'line', field: 'grossKg' });
    expect(resolveTag('precio unitario')).toEqual({ kind: 'line', field: 'unitPrice' });
    expect(resolveTag('pzas por tarima')).toEqual({ kind: 'line', field: 'piecesPerPallet' });
    expect(
      resolveTag('cantidad total M20 pero escrita con letra en ingles (one thousand thrirty one)for example'),
    ).toEqual({ kind: 'doc', field: 'amountWords' });
    expect(resolveTag('Envío sin prefijo')).toEqual({ kind: 'doc', field: 'invoiceDigits' });
    expect(resolveTag('lo que sea')).toBeUndefined();
  });

  it('total con letra igual al CI real', () => {
    expect(amountToWordsUSD(121415.3752)).toBe(
      'SAY US DOLLARS ONE HUNDRED AND TWENTY-ONE THOUSAND FOUR HUNDRED AND FIFTEEN AND THIRTY-EIGHT CENTS ONLY',
    );
    expect(numberToEnglish(1031)).toBe('ONE THOUSAND AND THIRTY-ONE');
    expect(numberToEnglish(2000000)).toBe('TWO MILLION');
    expect(amountToWordsUSD(500)).toBe('SAY US DOLLARS FIVE HUNDRED ONLY');
  });

  it('detecta si un template trae etiquetas', async () => {
    expect(await templateHasTags(CI_TPL)).toBe(true);
    expect(await templateHasTags(PL_TPL)).toBe(false);
  });
});

describe('CI de SLP con etiquetas', () => {
  it('un renglón: sale igual que el GMP261133 real', async () => {
    const doc: PackingListDoc = { invoiceNo: 'GMP261130', destinations: ['GM SAN LUIS P'], missingData: [], lines: [line] };
    const { bytes, unknownTags } = await fillTaggedTemplate(CI_TPL, doc, new Date(2026, 10, 23));
    expect(unknownTags).toEqual([]);
    const ws = await sheet(bytes);
    const ex = await sheet(CI_EXAMPLE);
    for (const ref of ['B4', 'A19', 'B19', 'C19', 'D19', 'F19', 'G19', 'H19', 'I19', 'J19', 'A20', 'H20', 'A21', 'A23', 'J25']) {
      expect([ref, val(ws.getCell(ref).value)]).toEqual([ref, val(ex.getCell(ref).value)]);
    }
    expect((ws.getCell('M4').value as Date).toISOString().slice(0, 10)).toBe('2026-11-23');
    expect(ws.getCell('M4').numFmt).toBe(ex.getCell('M4').numFmt);
    expect(ws.getCell('L19').value).toMatchObject({ formula: 'G19*K19', result: 121415.3752 });
    expect(ws.getCell('G20').value).toMatchObject({ formula: 'SUM(G19:G19)', result: 1400 });
    expect(ws.getCell('L20').value).toMatchObject({ formula: 'SUM(L19:L19)', result: 121415.3752 });
    // en el CI real el precio quedó como texto; aquí va como número para que L19 = G19*K19 calcule
    expect(ws.getCell('K19').value).toBe(Number(ex.getCell('K19').value));
    expect(ws.getCell('K19').numFmt).toBe(ex.getCell('K19').numFmt);
  });

  it('dos partes: repite el renglón, recorre subtotal, letra, leyenda y firma', async () => {
    const doc: PackingListDoc = {
      invoiceNo: 'GMS261123',
      destinations: ['GM SILAO'],
      missingData: [],
      lines: [
        line,
        { ...line, partCode: '84000910', easCode: '1001170000', pieces: 64, pallets: 2, piecesPerPallet: 32, netKg: 500, grossKg: 540, unitPrice: 10, amount: 640 },
      ],
    };
    const { bytes } = await fillTaggedTemplate(CI_TPL, doc, new Date(2026, 10, 27));
    const ws = await sheet(bytes);
    expect(ws.getCell('A19').value).toBe(1);
    expect(ws.getCell('A20').value).toBe(2);
    expect(ws.getCell('B20').value).toBe(84000910);
    expect(ws.getCell('D20').value).toBe('ALUMINIUM ALLOY WHEEL WITHOUT TIRES');
    expect(ws.getCell('F20').value).toBe('3NZ2002M');
    expect(ws.getCell('L20').value).toMatchObject({ formula: 'G20*K20', result: 640 });
    expect(ws.getCell('A21').value).toBe('SUBTOTAL');
    expect(ws.getCell('G21').value).toMatchObject({ formula: 'SUM(G19:G20)', result: 1464 });
    expect(ws.getCell('I21').value).toMatchObject({ formula: 'SUM(I19:I20)', result: 17468 });
    expect(ws.getCell('A22').value).toBe(
      'SAY US DOLLARS ONE HUNDRED AND TWENTY-TWO THOUSAND AND FIFTY-FIVE AND THIRTY-EIGHT CENTS ONLY',
    );
    expect(String(ws.getCell('A24').value)).toContain('Operación al amparo');
    expect(ws.getCell('J26').value).toBe('Lizhong Mexico, S. DE R.L. DE C.V.');
    const merges = (ws.model as unknown as { merges: string[] }).merges;
    expect(merges).toEqual(expect.arrayContaining(['D19:E19', 'L19:M19', 'D20:E20', 'L20:M20', 'A21:F21', 'L21:M21', 'A24:J24', 'A1:M1']));
    expect(ws.getRow(20).height).toBe(39.6);
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file('xl/drawings/drawing1.xml')!.async('string')).toContain('xdr:cxnSp');
  });
});

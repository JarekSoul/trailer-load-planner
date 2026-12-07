// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { docFileName } from '@infrastructure/docs/DocFileNames';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import type { GmCodeEntry } from '@infrastructure/edi/GmCodeListAdapter';
import {
  buildPackingLists,
  excelDateSerial,
  fillPackingListTemplate,
  packingListFileName,
  type PackingListDoc,
} from '@infrastructure/docs/PackingListGenerator';

const TEMPLATE = readFileSync(resolve(__dirname, '../fixtures/pl_template.xlsx'));

const row = (p: Partial<GmDailyPlanRow>): GmDailyPlanRow => ({
  sn: 1,
  customer: 'GMM',
  easCustomerCode: 'PT000118',
  easCode: '',
  partCode: 'NP-1',
  lizhongCode: 'LZ-1',
  pieces: 1000,
  deliveryDate: '27/11/2026',
  trailerQty: 1,
  gmDestination: 'GM SILAO',
  invoiceNo: 'GMS261124',
  truckGroupKey: 'SILAO#0',
  ...p,
});

const code = (p: Partial<GmCodeEntry>): GmCodeEntry => ({
  easCode: 'EAS-1',
  partCode: 'NP-1',
  lizhongCode: 'LZ-1',
  destinationKey: 'GM SILAO',
  realDestination: 'SILAO',
  piecesPerPallet: 250,
  netKgPerPallet: 100,
  grossKgPerPallet: 125,
  ...p,
});

const codes = [
  code({}),
  code({ partCode: 'NP-2', lizhongCode: 'LZ-2', piecesPerPallet: 25, netKgPerPallet: 303, grossKgPerPallet: 313 }),
];

async function load(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('sin hoja');
  return ws;
}

describe('buildPackingLists', () => {
  it('un PL por No. de envío; varias partes del mismo trailer en una sola hoja', () => {
    const docs = buildPackingLists({
      gmCodes: codes,
      rows: [
        row({}),
        row({ partCode: 'NP-2', lizhongCode: 'LZ-2', pieces: 1400 }),
        row({ invoiceNo: 'GMS261125', pieces: 500 }),
      ],
    });
    expect(docs.map((d) => d.invoiceNo)).toEqual(['GMS261124', 'GMS261125']);
    expect(docs[0]?.lines).toHaveLength(2);
    expect(docs[0]?.lines[1]).toMatchObject({ pallets: 56, piecesPerPallet: 25, netKg: 16968, grossKg: 17528 });
    expect(docs[1]?.lines).toEqual([
      expect.objectContaining({ partCode: 'NP-1', pallets: 2, netKg: 200, grossKg: 250 }),
    ]);
  });

  it('filtra por destino e incluye todo el trailer compartido', () => {
    const docs = buildPackingLists({
      gmCodes: codes,
      destination: 'GM SPRINGHILL',
      rows: [
        row({ gmDestination: 'GM SPRINGHILL', invoiceNo: 'GMU2611', truckGroupKey: 'SH#0' }),
        row({ gmDestination: 'GM FACTORY ZERO', partCode: 'NP-2', invoiceNo: 'GMU2611', truckGroupKey: 'SH#0' }),
        row({}),
      ],
    });
    expect(docs).toHaveLength(1);
    expect(docs[0]?.lines).toHaveLength(2);
  });

  it('marca partes sin datos', () => {
    const docs = buildPackingLists({ gmCodes: [], rows: [row({ partCode: 'X-9' })] });
    expect(docs[0]?.missingData).toEqual(['X-9']);
  });
});

describe('fillPackingListTemplate (template real GMP261134_PL)', () => {
  const date = new Date(2026, 10, 27);

  it('una parte: llena N4, N5 y la fila 20 sin mover el resto', async () => {
    const doc: PackingListDoc = {
      invoiceNo: 'GMS261123',
      destinations: ['GM SILAO'],
      missingData: [],
      lines: [
        { partCode: '26456296', easCode: '', unitPrice: null, amount: null, lizhongCode: '10071-1775', pieces: 1400, pallets: 56, piecesPerPallet: 25, netKg: 16968, grossKg: 17528 },
      ],
    };
    const res = await fillPackingListTemplate(TEMPLATE, doc, date);
    expect(res.totalsRow).toBe(21);
    const ws = await load(res.bytes);
    expect(ws.getCell('N5').value).toBe('GMS261123');
    expect(ws.getCell('N4').numFmt).toBe('dd/mm/yy;@');
    expect((ws.getCell('N4').value as Date).toISOString().slice(0, 10)).toBe('2026-11-27');
    expect(ws.getCell('A20').value).toBe(56);
    expect(ws.getCell('B20').value).toBe('PALLET');
    expect(ws.getCell('B20').font?.name).toBe('Times New Roman');
    expect(ws.getCell('C20').value).toBe('26456296 (10071-1775)');
    expect(ws.getCell('I20').value).toBe(25);
    expect(ws.getCell('J20').value).toBe('Pcs');
    expect(ws.getCell('L20').value).toBe(16968);
    expect(ws.getCell('M20').value).toBe('KG');
    expect(ws.getCell('N20').value).toBe(17528);
    expect(ws.getCell('O20').value).toBe('KG');
    expect(ws.getCell('A21').value).toBe('EN TOTAL');
    expect(ws.getCell('L21').value).toMatchObject({ formula: 'SUM(L20:L20)', result: 16968 });
    expect(ws.getCell('A22').value).toBe("TOTAL MEASUREMENT: 53' ");
  });

  it('tres partes: agrega filas, recorre totales/firma y combina C:H y J:K', async () => {
    const doc: PackingListDoc = {
      invoiceNo: 'GMP261140',
      destinations: ['GM SAN LUIS P'],
      missingData: [],
      lines: [
        { partCode: 'A1', easCode: '', unitPrice: null, amount: null, lizhongCode: 'L-1', pieces: 1000, pallets: 4, piecesPerPallet: 250, netKg: 400, grossKg: 500 },
        { partCode: 'A2', easCode: '', unitPrice: null, amount: null, lizhongCode: 'L-2', pieces: 100, pallets: 4, piecesPerPallet: 25, netKg: 1212, grossKg: 1252 },
        { partCode: 'A3', easCode: '', unitPrice: null, amount: null, lizhongCode: '', pieces: 50, pallets: 1, piecesPerPallet: 50, netKg: 10.5, grossKg: 30.25 },
      ],
    };
    const res = await fillPackingListTemplate(TEMPLATE, doc, date);
    expect(res.totalsRow).toBe(23);
    const ws = await load(res.bytes);
    expect(ws.getCell('C21').value).toBe('A2 (L-2)');
    expect(ws.getCell('C22').value).toBe('A3');
    expect(ws.getRow(22).height).toBe(30);
    expect(ws.getCell('B22').font?.name).toBe('Times New Roman');
    expect(ws.getCell('A23').value).toBe('EN TOTAL');
    expect(ws.getCell('I23').value).toMatchObject({ formula: 'SUMPRODUCT(A20:A22,I20:I22)', result: 1150 });
    expect(ws.getCell('L23').value).toMatchObject({ formula: 'SUM(L20:L22)', result: 1622.5 });
    expect(ws.getCell('N23').value).toMatchObject({ formula: 'SUM(N20:N22)', result: 1782.25 });
    expect(ws.getCell('A24').value).toBe("TOTAL MEASUREMENT: 53' ");
    expect(ws.getCell('L26').value).toBe('Lizhong Mexico, S. DE R.L. DE C.V.');
    const merges = (ws.model as unknown as { merges: string[] }).merges;
    for (const m of ['C20:H20', 'C21:H21', 'C22:H22', 'J22:K22', 'A23:F23', 'J23:K23', 'A24:M24', 'N24:O24', 'A19:B19']) {
      expect(merges).toContain(m);
    }
    expect(merges).not.toContain('A21:F21');

    // la línea de firma se recorre 2 filas y se conserva
    const zip = await JSZip.loadAsync(res.bytes);
    const drawing = await zip.file('xl/drawings/drawing1.xml')!.async('string');
    expect(drawing).toContain('<xdr:row>30</xdr:row>');
    expect(drawing).toContain('xdr:cxnSp');
    const wbXml = await zip.file('xl/workbook.xml')!.async('string');
    expect(wbXml).toContain('fullCalcOnLoad="1"');
  });

  it('variante Silao: fila 20 combinada A:H y sin fila EN TOTAL', async () => {
    // Arma la variante a partir del template de SLP
    const z = await JSZip.loadAsync(TEMPLATE);
    let x = await z.file('xl/worksheets/sheet1.xml')!.async('string');
    x = x.replace(/<row r="21"[\s\S]*?<\/row>/, '');
    x = x.replace(/<row r="22"([\s\S]*?)<\/row>/, (_a, body: string) =>
      `<row r="21"${body.replace(/([A-P])22"/g, '$121"').replace('<c r="N21" s="37"/>', '<c r="N21" s="37"><f>N20</f><v>1</v></c>')}</row>`,
    );
    x = x.replace(/<row r="24"([\s\S]*?)<\/row>/, (_a, body: string) => `<row r="23"${body.replace(/L24"/g, 'L23"')}</row>`);
    x = x
      .replace('<mergeCell ref="C20:H20"/>', '<mergeCell ref="A20:H20"/>')
      .replace(/<mergeCell ref="(A21:F21|J21:K21)"\/>/g, '')
      .replace('<mergeCell ref="A22:M22"/>', '<mergeCell ref="A21:M21"/>')
      .replace('<mergeCell ref="N22:O22"/>', '<mergeCell ref="N21:O21"/>');
    expect(x).toContain('A20:H20');
    expect(x).not.toContain('<row r="22"');
    expect(x).toContain('<f>N20</f>');
    z.file('xl/worksheets/sheet1.xml', x);
    const silaoTpl = await z.generateAsync({ type: 'uint8array' });

    const doc: PackingListDoc = {
      invoiceNo: 'GMS261123',
      destinations: ['GM SILAO'],
      missingData: [],
      lines: [
        { partCode: '85123456', easCode: '', unitPrice: null, amount: null, lizhongCode: '10071-1', pieces: 528, pallets: 22, piecesPerPallet: 24, netKg: 11000, grossKg: 11880 },
        { partCode: '84000910', easCode: '', unitPrice: null, amount: null, lizhongCode: '10071-2', pieces: 64, pallets: 2, piecesPerPallet: 32, netKg: 500, grossKg: 540 },
      ],
    };
    const res = await fillPackingListTemplate(silaoTpl, doc, date);
    const ws = await load(res.bytes);
    expect(ws.getCell('B20').value).toBe('PALLET');
    expect(ws.getCell('C20').value).toBe('85123456 (10071-1)');
    expect(ws.getCell('C21').value).toBe('84000910 (10071-2)');
    expect(ws.getCell('A22').value).toBe("TOTAL MEASUREMENT: 53' ");
    expect(ws.getCell('N22').value).toMatchObject({ formula: 'SUM(N20:N21)' });
    const merges = (ws.model as unknown as { merges: string[] }).merges;
    expect(merges).not.toContain('A20:H20');
    expect(merges).toEqual(expect.arrayContaining(['C20:H20', 'C21:H21', 'J21:K21', 'A22:M22', 'N22:O22']));
  });

  it('nombre de archivo por envío', () => {
    expect(packingListFileName('GMS261123', 'GMP261134_PL.xlsx')).toBe('GMS261123 PL.xlsx');
    expect(docFileName('pl', 'GMP261136')).toBe('GMP261136 PL.xlsx');
    expect(docFileName('ci', 'GMS261122')).toBe('GMS261122 CI.xlsx');
    expect(docFileName('bol', 'GMS261119')).toBe('LZMX_BOL_261119.xlsx');
    expect(docFileName('etiquetas', 'GMU261109', 'x.xlsm')).toBe('GMU261109 Label.xlsm');
    expect(excelDateSerial(date)).toBe(46353);
  });
});

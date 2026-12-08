// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { parseGmCodeListFile } from '@infrastructure/edi/GmCodeListAdapter';
import { buildPackingLists } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate, resolveTag } from '@infrastructure/docs/TaggedTemplateFiller';
import { docFileName } from '@infrastructure/docs/DocFileNames';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const TPL = fx('bol_template_silao.xlsx');
const EX = fx('bol_example_silao.xlsx');
const gmCodes = parseGmCodeListFile('codes.xlsx', ab(fx('code_list.xlsx')));

async function sheet(bytes: Uint8Array | Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('sin hoja');
  return ws;
}
const num = (v: ExcelJS.CellValue): number | null => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  return null;
};
const row = (p: Partial<GmDailyPlanRow>): GmDailyPlanRow => ({
  sn: 1, customer: 'GMM', easCustomerCode: 'PT000118', easCode: '', partCode: '85703656', lizhongCode: '', pieces: 528,
  deliveryDate: '27/11/2026', trailerQty: 1, gmDestination: 'GM SILAO', invoiceNo: 'GMS261123', truckGroupKey: 'SILAO#0',
  ...p,
});
const INFO = { trailerNo: '53992', plateNo: '67BF7R', sealNo: 'YT132954' };

describe('BOL', () => {
  it('reconoce las etiquetas del BOL', () => {
    expect(resolveTag('no de caja')).toEqual({ kind: 'doc', field: 'trailerNo' });
    expect(resolveTag('no de placa')).toEqual({ kind: 'doc', field: 'plateNo' });
    expect(resolveTag('no de sello')).toEqual({ kind: 'doc', field: 'sealNo' });
    expect(resolveTag('no de pallets enviados')).toEqual({ kind: 'line', field: 'pallets' });
    expect(resolveTag('no de piezas x pallet de cada no de parte')).toEqual({ kind: 'line', field: 'piecesPerPallet' });
    expect(resolveTag('no de parte + no de parte de lizhong con formato noparte (noparte-lizhong)')).toEqual({
      kind: 'line',
      field: 'description',
    });
    expect(
      resolveTag('total de piezas no pallets x no de piezas por pallet + no pallets x no de piezas por pallet por cada numero de parte'),
    ).toEqual({ kind: 'doc', field: 'totalPieces' });
    expect(docFileName('bol', 'GMS261123', 'LZMX_BOL_GMSTemplate.xlsx')).toBe('LZMX_BOL_261123.xlsx');
  });

  it('Silao: sale igual que el LZMX_BOL_GMS261123 real', async () => {
    const docs = buildPackingLists({ rows: [row({})], gmCodes, destination: 'GM SILAO' });
    const { bytes, unknownTags, missing } = await fillTaggedTemplate(TPL, docs[0]!, new Date(2026, 10, 30), {
      shipDate: new Date(2026, 10, 27, 12),
      trailerInfo: INFO,
    });
    expect(unknownTags).toEqual([]);
    expect(missing).toEqual([]);
    const ws = await sheet(bytes);
    const ex = await sheet(EX);
    for (const ref of ['P2', 'P8', 'P9', 'A30', 'C30', 'F30', 'J30', 'B30', 'E30', 'G30', 'A33', 'Q35']) {
      expect([ref, ws.getCell(ref).value]).toEqual([ref, ex.getCell(ref).value]);
    }
    expect((ws.getCell('P10').value as Date).toISOString().slice(0, 10)).toBe('2026-11-27');
    expect(ws.getCell('P10').numFmt).toBe(ex.getCell('P10').numFmt);
    expect(num(ws.getCell('H24').value)).toBe(22);
    expect(num(ws.getCell('K24').value)).toBe(11880);
    expect(num(ws.getCell('A31').value)).toBe(22);
    expect(num(ws.getCell('C31').value)).toBe(528);
    expect(num(ws.getCell('F31').value)).toBe(11880);
  });

  it('2 partes: repite el renglón 30 y los totales suman las dos', async () => {
    const docs = buildPackingLists({
      rows: [row({ partCode: '86798910', pieces: 512 }), row({ partCode: '86798911', pieces: 1024 })],
      gmCodes,
      destination: 'GM SILAO',
    });
    const { bytes, missing } = await fillTaggedTemplate(TPL, docs[0]!, new Date(2026, 10, 30), { trailerInfo: INFO });
    expect(missing).toEqual([]);
    const ws = await sheet(bytes);
    expect([ws.getCell('A30').value, ws.getCell('C30').value, ws.getCell('J30').value]).toEqual([16, 32, '86798910 (10095-1885)']);
    expect([ws.getCell('A31').value, ws.getCell('C31').value]).toEqual([32, 32]);
    expect(String(ws.getCell('J31').value)).toMatch(/^86798911 \(/);
    expect(num(ws.getCell('A32').value)).toBe(48);
    expect(num(ws.getCell('C32').value)).toBe(1536);
    expect(num(ws.getCell('F32').value)).toBe(48 * 540);
    expect(num(ws.getCell('H24').value)).toBe(48);
    expect(num(ws.getCell('K24').value)).toBe(48 * 540);
    expect(ws.getCell('A33').text).toMatch(/^Where the rate/);
  });

  it('sin caja/placa/sello: se genera igual y avisa', async () => {
    const docs = buildPackingLists({ rows: [row({})], gmCodes, destination: 'GM SILAO' });
    const { bytes, missing } = await fillTaggedTemplate(TPL, docs[0]!, new Date(2026, 10, 30), {
      trailerInfo: { trailerNo: '53992' },
    });
    expect(bytes.length).toBeGreaterThan(0);
    expect(missing).toEqual(['placas', 'No. de sello']);
    const ws = await sheet(bytes);
    expect(ws.getCell('P8').value).toBe('53992 /  PLATES: ');
  });
});

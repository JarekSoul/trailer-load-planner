import { describe, expect, it } from 'vitest';
import { buildGmDailyPlanRows } from '@infrastructure/index';
import { shipmentPrecision } from '@domain/shipping/GmShippingRules';
import { buildGmDailySummary } from '@domain/shipping/GmDailySummary';
import { buildPackingLists } from '@domain/shipping/PackingList';
import type { GmCodeEntry } from '@domain/shipping/GmCodes';
import type { GmDailyPlanRow } from '@domain/shipping/GmDailyPlanRow';
import { fillCsvTemplate, parseCsv } from '@infrastructure/docs/CsvTemplateFiller';

const row = (p: Partial<GmDailyPlanRow>): GmDailyPlanRow => ({
  sn: 1, customer: 'GM LLC', easCustomerCode: 'PT000117', easCode: '', partCode: '85124940', lizhongCode: '',
  pieces: 143, deliveryDate: '11/12/2026', trailerQty: 1, gmDestination: 'GM BURTON MI', invoiceNo: 'GMU261214',
  truckGroupKey: 'BURTON#0', ...p,
});
const code = (dest: string, key: string): GmCodeEntry => ({
  easCode: 'EAS-1', partCode: '85124940', lizhongCode: 'LZ-1', destinationKey: key, realDestination: dest,
  piecesPerPallet: 20, unitPrice: 2, netKgPerPallet: 360, grossKgPerPallet: 365, // tara 5 kg por tarima
});
const codes = [code('BURTON', 'GM BURTON MI'), code('ORION', 'ORION'), code('FACTORY ZERO', 'GM FACTORY ZERO'), code('SILAO', 'GM SILAO')];

describe('precisión del envío por destino', () => {
  it.each([
    ['GM BURTON MI', 'exact'], ['ORION', 'exact'], ['GM FORT WAYNE', 'exact'], ['GM FACTORY ZERO', 'exact'],
    ['GM AUBURN HILLS', 'exact'], ['GM SPRINGHILL', 'roundUp'], ['GM SILAO', 'standard'], ['GM SAN LUIS P', 'standard'],
  ])('%s → %s', (dest, expected) => expect(shipmentPrecision(dest)).toBe(expected));
});

describe('envío exacto: pallets completos + pallet con el sobrante', () => {
  it('Burton pidió 143 con 20 por pallet: 7 pallets de 20 y 1 de 3, 8 tarimas y tara por cada una', () => {
    const l = buildGmDailySummary({ date: '', gmCodes: codes, rows: [row({})] }).destinations[0]!.lines[0]!;
    expect(l.pieces).toBe(143);
    expect(l.packaging).toEqual([{ pallets: 7, piecesPerPallet: 20 }, { pallets: 1, piecesPerPallet: 3 }]);
    expect(l.pallets).toBe(8);
    expect(l.netKg).toBe(2574); // 143 × 18 kg
    expect(l.grossKg).toBe(2609.75); // bruto proporcional: 143 × 365 / 20
  });

  it('si las piezas son múltiplo del pallet no se inventa un pallet parcial', () => {
    const l = buildGmDailySummary({ date: '', gmCodes: codes, rows: [row({ pieces: 140 })] }).destinations[0]!.lines[0]!;
    expect(l.packaging).toBeUndefined();
    expect(l.pallets).toBe(7);
  });

  it('menos piezas que un pallet: un solo pallet con lo que piden', () => {
    const l = buildGmDailySummary({ date: '', gmCodes: codes, rows: [row({ pieces: 3 })] }).destinations[0]!.lines[0]!;
    expect(l.packaging).toEqual([{ pallets: 1, piecesPerPallet: 3 }]);
    expect(l.pallets).toBe(1);
  });

  it('Factory Zero usa las 24 por tarima de la regla de embarque', () => {
    const l = buildGmDailySummary({ date: '', gmCodes: codes, rows: [row({ pieces: 50, gmDestination: 'GM FACTORY ZERO', truckGroupKey: 'SPRINGHILL_FACTORY_ZERO#0' })] }).destinations[0]!.lines[0]!;
    expect(l.packaging).toEqual([{ pallets: 2, piecesPerPallet: 24 }, { pallets: 1, piecesPerPallet: 2 }]);
  });

  it('Silao (camión completo) NO se separa: sigue contando tarimas redondeadas hacia arriba', () => {
    const l = buildGmDailySummary({ date: '', gmCodes: codes, rows: [row({ pieces: 143, gmDestination: 'GM SILAO', truckGroupKey: 'SILAO#0' })] }).destinations[0]!.lines[0]!;
    expect(l.packaging).toBeUndefined();
    expect(l.pallets).toBe(8);
  });

  it('una excepción de empaque capturada a mano manda sobre la separación automática', () => {
    const l = buildGmDailySummary({ date: '', gmCodes: codes, rows: [row({ packaging: [{ pallets: 5, piecesPerPallet: 29 }], pieces: 145 })] }).destinations[0]!.lines[0]!;
    expect(l.packaging).toEqual([{ pallets: 5, piecesPerPallet: 29 }]);
  });
});

describe('etiquetas CSV con envío exacto', () => {
  const tpl = [
    'BARCODE,MGOCSVFLAT,1',
    'Shipment ID,{NO. ENVIO}',
    '',
    'Pack No,G/M/I,Part Number,Security,PO Number,Kanban,Packaging Type,Number Of Package,Package STD,Gross Weight',
    '{CONSECUTIVO},I,{PART NUMBER},Y,PO1,,Pallet,{NO PALLETES X SERVICIO},{PACKAGE STD},{GROSS WEIGHT KG}',
    '',
  ].join('\r\n');

  it('una fila por tipo de pallet: 7 de 20 con su peso y 1 de 3 con el peso proporcional', () => {
    const doc = buildPackingLists({ rows: [row({})], gmCodes: codes })[0]!;
    const out = new TextDecoder().decode(fillCsvTemplate(new TextEncoder().encode(tpl), doc).bytes);
    const data = parseCsv(out).filter((r) => r[1] === 'I');
    expect(data).toHaveLength(2);
    expect(data[0]!.slice(0, 10)).toEqual(['1', 'I', '85124940', 'Y', 'PO1', '', 'Pallet', '7', '20', '365']);
    expect(data[1]!.slice(0, 10)).toEqual(['2', 'I', '85124940', 'Y', 'PO1', '', 'Pallet', '1', '3', '54.75']); // 3 × 365 / 20
  });
});

describe('Springhill: nunca de menos, a lo más un pallet de más', () => {
  const gmCodes = [{ easCode: 'E', partCode: '42912322', lizhongCode: 'L', destinationKey: 'GM SPRINGHILL', realDestination: 'SPRINGHILL' }];
  const counters = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };
  const mk = (pieces: number) =>
    buildGmDailyPlanRows({ orders: [{ partCode: '42912322', destinationName: 'GM SPRINGHILL', destinationId: 's', pieces }], gmCodes, deliveryDate: '2026-12-11', counters }).rows[0]!;

  it('pidieron 70 con 18 por pallet: se mandan 4 pallets completos (72)', () => {
    const r = mk(70);
    expect(r.pieces).toBe(72);
    expect(r.packaging).toEqual([{ pallets: 4, piecesPerPallet: 18 }]);
    expect(r.plannedPieces).toBe(70);
  });

  it('si ya son pallets completos no cambia nada', () => {
    const r = mk(72);
    expect(r.pieces).toBe(72);
    expect(r.packaging).toBeUndefined();
  });
});

describe('unir renglones de la misma parte', () => {
  it('143 (7×20 + 1×3) y 40 sin separación quedan 9×20 y 1×3', () => {
    const doc = buildPackingLists({ rows: [row({}), row({ pieces: 40, invoiceNo: 'GMU261214' })], gmCodes: codes })[0]!;
    expect(doc.lines[0]!.pieces).toBe(183);
    expect(doc.lines[0]!.packaging).toEqual([{ pallets: 9, piecesPerPallet: 20 }, { pallets: 1, piecesPerPallet: 3 }]);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { fillPackingListTemplate } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate } from '@infrastructure/docs/TaggedTemplateFiller';

describe('PL, CI y BOL con envío exacto', () => {
  const doc = () => buildPackingLists({ rows: [row({})], gmCodes: codes })[0]!;
  const sheet = async (bytes: Uint8Array) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    return wb.worksheets[0]!;
  };

  it('el PL saca una fila de 7 pallets de 20 y otra de 1 pallet de 3, con sus pesos', async () => {
    const tpl = readFileSync(resolve(__dirname, '../fixtures/pl_template.xlsx'));
    const ws = await sheet((await fillPackingListTemplate(tpl, doc())).bytes);
    expect([ws.getCell('A20').value, ws.getCell('I20').value, ws.getCell('N20').value]).toEqual([7, 20, 2555]); // 7 × 365
    expect([ws.getCell('A21').value, ws.getCell('I21').value, ws.getCell('N21').value]).toEqual([1, 3, 54.75]);
  });

  it('el CI/BOL con etiquetas repite la parte por tipo de pallet y los totales cuadran', async () => {
    const { expandPackagingLines } = await import('@domain/shipping/DocTags');
    const d = expandPackagingLines(doc());
    expect(d.lines.map((l) => [l.pieces, l.pallets, l.piecesPerPallet])).toEqual([[140, 7, 20], [3, 1, 3]]);
    expect(d.lines.reduce((s, l) => s + l.pieces, 0)).toBe(143);
    expect(d.lines.map((l) => l.amount)).toEqual([280, 6]); // precio 2 × piezas
    expect(d.lines[0]!.netKg).toBe(2520); // 7 × 360
    expect(d.lines[1]!.netKg).toBe(54); // 3 × 18
    const tpl = readFileSync(resolve(__dirname, '../fixtures/ci_template_silao.xlsx'));
    const res = await fillTaggedTemplate(tpl, doc(), new Date(2026, 11, 11));
    expect(res.bytes.length).toBeGreaterThan(0);
  });
});

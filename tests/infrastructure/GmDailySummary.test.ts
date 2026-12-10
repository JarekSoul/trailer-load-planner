import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import type { GmCodeEntry } from '@infrastructure/edi/GmCodeListAdapter';
import {
  buildGmDailySummary,
  exportGmDailySummaryWorkbookBlob,
} from '@infrastructure/edi/GmDailySummary';

const row = (p: Partial<GmDailyPlanRow>): GmDailyPlanRow => ({
  sn: 1,
  customer: 'GMM',
  easCustomerCode: 'PT000118',
  easCode: '',
  partCode: 'NP-1',
  lizhongCode: '',
  pieces: 1000,
  deliveryDate: '27/11/2026',
  trailerQty: 1,
  gmDestination: 'GM SILAO',
  invoiceNo: 'GMS261124',
  truckGroupKey: 'SILAO#0',
  ...p,
});

const codes: GmCodeEntry[] = [
  {
    easCode: 'EAS-1',
    partCode: 'NP-1',
    lizhongCode: 'LZ-1',
    destinationKey: 'GM SILAO',
    realDestination: 'SILAO',
    piecesPerPallet: 250,
    unitPrice: 2.5,
    netKgPerPallet: 100, // 0.4 kg/pz × 250
    grossKgPerPallet: 125, // tara 25 kg por tarima
  },
];

describe('GmDailySummary', () => {
  it('agrupa por destino y calcula tarimas, importe y KG', () => {
    const s = buildGmDailySummary({
      date: '2026-11-27',
      gmCodes: codes,
      rows: [
        row({}),
        row({ invoiceNo: 'GMS261125', pieces: 600 }),
        row({
          partCode: 'NP-2',
          customer: 'GM LLC',
          easCustomerCode: 'PT000117',
          gmDestination: 'GM AUBURN HILLS', // sin regla de embarque → usa catálogo
          invoiceNo: 'GMU261110',
          pieces: 300,
        }),
      ],
      catalogPiecesPerPallet: { 'NP-2': 100 },
    });

    expect(s.destinations.map((d) => d.gmDestination)).toEqual(['GM SILAO', 'GM AUBURN HILLS']);
    const silao = s.destinations[0]!;
    expect(silao.invoices).toEqual(['GMS261124', 'GMS261125']);
    expect(silao.totals).toMatchObject({
      pieces: 1600,
      pallets: 4 + 3,
      amount: 4000,
      netKg: 640, // 1000 pz → 400 + 600 pz → 240
      grossKg: 640 + 25 * 7, // tara de 7 tarimas
      trailers: 2,
      missingPrice: 0,
    });
    expect(silao.lines[0]).toMatchObject({ easCode: 'EAS-1', lizhongCode: 'LZ-1' });

    const arl = s.destinations[1]!;
    expect(arl.lines[0]?.pallets).toBe(3); // del catálogo
    expect(arl.lines[0]?.amount).toBeNull(); // sin precio en lista
    expect(arl.totals.missingPrice).toBe(1);
    expect(s.partsMissingData).toEqual(['NP-2']);
    expect(s.totals.pieces).toBe(1900);
    expect(s.totals.trailers).toBe(3);
  });

  it('exporta el resumen a Excel', async () => {
    const s = buildGmDailySummary({ date: '2026-11-27', gmCodes: codes, rows: [row({})] });
    const blob = await exportGmDailySummaryWorkbookBlob(s);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const values: string[] = [];
    ws.eachRow((r) => values.push(String(r.getCell(1).value ?? '')));
    expect(values.some((v) => v.includes('GM SILAO'))).toBe(true);
    expect(values).toContain('TOTAL DEL DÍA');
  });
});

describe('Excepción de empaque en resumen y packing list', () => {
  const exRow = row({
    pieces: 1260,
    plannedPieces: 1000,
    packaging: [{ pallets: 42, piecesPerPallet: 30 }],
  });

  it('las tarimas salen de la excepción, no del estándar, y los kilos siguen a las piezas reales', () => {
    const s = buildGmDailySummary({ date: '2026-12-09', gmCodes: codes, rows: [exRow] });
    const l = s.destinations[0]!.lines[0]!;
    expect(l.pieces).toBe(1260);
    expect(l.pallets).toBe(42); // sin excepción serían ceil(1260/250) = 6
    expect(l.piecesPerPallet).toBe(30);
    expect(l.netKg).toBe(504); // 1260 pz × 0.4 kg
    expect(l.grossKg).toBe(504 + 25 * 42); // tara por tarima real
  });

  it('con dos renglones de empaque suma las tarimas de ambos', () => {
    const s = buildGmDailySummary({
      date: '2026-12-09',
      gmCodes: codes,
      rows: [
        row({
          pieces: 1160,
          packaging: [
            { pallets: 20, piecesPerPallet: 25 },
            { pallets: 22, piecesPerPallet: 30 },
          ],
        }),
      ],
    });
    expect(s.destinations[0]!.lines[0]!.pallets).toBe(42);
  });

  it('el packing list conserva el empaque real al unir renglones de la misma parte', async () => {
    const { buildPackingLists } = await import('@domain/shipping/PackingList');
    const docs = buildPackingLists({ rows: [exRow], gmCodes: codes });
    const l = docs[0]!.lines[0]!;
    expect(l.pieces).toBe(1260);
    expect(l.pallets).toBe(42);
    expect(l.packaging).toEqual([{ pallets: 42, piecesPerPallet: 30 }]);
  });
});

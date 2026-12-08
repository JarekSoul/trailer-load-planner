import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import {
  buildGmDailyPlanRows,
  planMergeRanges,
  writeGmDailyPlanRowsToBlob,
} from '@infrastructure/edi/GmDailyPlanExporter';

const o = (partCode: string, destinationName: string, pieces: number) => ({
  partCode, destinationName, destinationId: destinationName, pieces,
});
// Plan de hoy: SLP x3 camiones completos, Silao (1 completo + 1 camión con 2 partes), Auburn (3 partes), Springhill (4) + Factory Zero (1) en un camión
const orders = [
  o('26456296', 'GM SAN LUIS P', 4200),
  o('85703656', 'GM SILAO', 528),
  o('86798910', 'GM SILAO', 512),
  o('86798911', 'GM SILAO', 512),
  o('84570309', 'AUBURN HILLS', 16),
  o('85703657', 'AUBURN HILLS', 4),
  o('86798912', 'AUBURN HILLS', 5),
  o('42912320', 'SPRINGHILL', 54),
  o('42912322', 'SPRINGHILL', 36),
  o('85149605', 'SPRINGHILL', 36),
  o('85149608', 'SPRINGHILL', 18),
  o('86819032', 'FACTORY ZERO', 24),
];
const plan = () =>
  buildGmDailyPlanRows({
    orders, gmCodes: [], deliveryDate: '2026-12-09', counters: { GMS: 6, GMP: 15, GMM: 1, GMU: 12 },
    partCapacities: { '85703656': 528, '26456296': 1400 },
  });

describe('Plan del día — Springhill y Factory Zero', () => {
  it('mismo camión (un trailer) pero cada destino con su propio consecutivo', () => {
    const { rows, nextCounters } = plan();
    const sp = rows.filter((r) => r.gmDestination === 'GM SPRINGHILL');
    const fz = rows.filter((r) => r.gmDestination === 'GM FACTORY ZERO');
    expect(new Set(sp.map((r) => r.invoiceNo)).size).toBe(1);
    expect(fz).toHaveLength(1);
    expect(sp[0]!.invoiceNo).not.toBe(fz[0]!.invoiceNo);
    expect(Number(fz[0]!.invoiceNo.slice(-2))).toBe(Number(sp[0]!.invoiceNo.slice(-2)) + 1);
    // Springhill primero y luego Factory Zero, y el trailer solo se cuenta una vez
    const iFz = rows.indexOf(fz[0]!);
    expect(rows.slice(iFz - sp.length, iFz)).toEqual(sp);
    expect([...sp, ...fz].filter((r) => r.trailerQty !== '')).toHaveLength(1);
    expect(nextCounters.GMU).toBeGreaterThan(12);
  });

  it('ningún número de envío se repite entre destinos distintos', () => {
    const { rows } = plan();
    const dest = new Map<string, string>();
    for (const r of rows) {
      const prev = dest.get(r.invoiceNo);
      if (prev) expect(prev).toBe(r.gmDestination);
      dest.set(r.invoiceNo, r.gmDestination);
    }
  });
});

describe('Plan del día — celdas combinadas', () => {
  it('Delivery y Trailer por camión; Destination e INV por envío', () => {
    const { rows } = plan();
    const merges = planMergeRanges(rows);
    const inv = merges.filter((m) => m.cols[0] === 10);
    const truck = merges.filter((m) => m.cols[0] === 8);
    // Springhill (4 filas) es un envío combinado; Factory Zero (1 fila) no
    const spFirst = 3 + rows.findIndex((r) => r.gmDestination === 'GM SPRINGHILL');
    expect(inv).toContainEqual({ cols: [10, 11], from: spFirst, to: spFirst + 3 });
    // el camión Springhill + Factory Zero abarca las 5 filas
    expect(truck).toContainEqual({ cols: [8, 9], from: spFirst, to: spFirst + 4 });
    // los camiones completos de una sola fila no se combinan
    expect(merges.every((m) => m.to > m.from)).toBe(true);
  });

  it('el Excel descargado trae las combinaciones y los valores en la primera celda', async () => {
    const { rows } = plan();
    const blob = await writeGmDailyPlanRowsToBlob(rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const spRow = 3 + rows.findIndex((r) => r.gmDestination === 'GM SPRINGHILL');
    expect(ws.getCell(spRow + 1, 10).isMerged).toBe(true);
    expect(ws.getCell(spRow, 10).value).toBe('GM SPRINGHILL');
    expect(ws.getCell(spRow + 4, 10).value).toBe('GM FACTORY ZERO'); // Factory Zero, envío aparte
    expect(ws.getCell(spRow + 4, 10).isMerged).toBe(false);
    expect(ws.getCell(spRow + 4, 8).isMerged).toBe(true); // pero comparte Delivery/Trailer
    expect(ws.getCell(spRow, 9).value).toBe(1);
  });
});

// @vitest-environment node
/**
 * Revisión general: con varias partes en un trailer, los totales/subtotales de TODOS los
 * documentos deben sumar todas las partes (no solo la primera).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { PackingListDoc, PackingListLine } from '@infrastructure/docs/PackingListGenerator';
import { fillPackingListTemplate } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate } from '@infrastructure/docs/TaggedTemplateFiller';
import { fillCsvTemplate, parseCsv } from '@infrastructure/docs/CsvTemplateFiller';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));

async function sheet(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('sin hoja');
  return ws;
}
/** Valor numérico de una celda: número directo o resultado en caché de la fórmula */
const num = (v: ExcelJS.CellValue): number | null => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  return null;
};
const rowWith = async (ws: ExcelJS.Worksheet, text: RegExp) => {
  let found = 0;
  ws.eachRow((r, n) => {
    if (!found && typeof r.getCell(1).value === 'string' && text.test(r.getCell(1).value as string)) found = n;
  });
  return found;
};

const ln = (partCode: string, pallets: number, ppp: number, netPP: number, grossPP: number, price: number): PackingListLine => ({
  partCode,
  easCode: `EAS${partCode}`,
  lizhongCode: `LZ-${partCode.slice(-3)}`,
  pieces: pallets * ppp,
  pallets,
  piecesPerPallet: ppp,
  netKg: pallets * netPP,
  grossKg: pallets * grossPP,
  unitPrice: price,
  amount: Math.round(pallets * ppp * price * 100) / 100,
  gmDestination: 'GM SILAO',
});
const lines = [
  ln('85703656', 10, 24, 500, 540, 179.52107404),
  ln('86798910', 8, 32, 500, 540, 108.60116758),
  ln('86798911', 6, 32, 500, 540, 119.8997401),
];
const doc: PackingListDoc = { invoiceNo: 'GMS261150', destinations: ['GM SILAO'], missingData: [], lines };
const T = {
  pieces: lines.reduce((s, l) => s + l.pieces, 0),
  pallets: lines.reduce((s, l) => s + (l.pallets ?? 0), 0),
  net: lines.reduce((s, l) => s + (l.netKg ?? 0), 0),
  gross: lines.reduce((s, l) => s + (l.grossKg ?? 0), 0),
  amount: lines.reduce((s, l) => s + (l.amount ?? 0), 0),
};
const now = new Date(2026, 10, 30);

describe('3 partes en un trailer: los totales suman todo', () => {
  it('PL (mapeo fijo, fila EN TOTAL con =A20*I20, =L20, =N20)', async () => {
    const ws = await sheet((await fillPackingListTemplate(fx('pl_template.xlsx'), doc, now)).bytes);
    const r = await rowWith(ws, /EN TOTAL/);
    expect(r).toBe(23);
    expect(num(ws.getCell(`I${r}`).value)).toBe(T.pieces);
    expect(num(ws.getCell(`L${r}`).value)).toBe(T.net);
    expect(num(ws.getCell(`N${r}`).value)).toBe(T.gross);
  });

  it('CI SLP (subtotal con =G19, =I19, =J19, =L19)', async () => {
    const ws = await sheet((await fillTaggedTemplate(fx('ci_template_slp.xlsx'), doc, now)).bytes);
    const r = await rowWith(ws, /SUBTOTAL/);
    expect(r).toBe(22);
    expect(num(ws.getCell(`G${r}`).value)).toBe(T.pieces);
    expect(num(ws.getCell(`I${r}`).value)).toBe(T.net);
    expect(num(ws.getCell(`J${r}`).value)).toBe(T.gross);
    expect(num(ws.getCell(`L${r}`).value)).toBeCloseTo(T.amount, 1);
    expect(String(ws.getCell(`A${r + 1}`).value)).toMatch(/^SAY US DOLLARS/);
  });

  it('CI Silao con etiquetas {suma …}', async () => {
    const ws = await sheet((await fillTaggedTemplate(fx('ci_template_silao.xlsx'), doc, now)).bytes);
    const r = await rowWith(ws, /SUBTOTAL/);
    expect(r).toBe(22);
    expect(num(ws.getCell(`G${r}`).value)).toBe(T.pieces);
    expect(num(ws.getCell(`I${r}`).value)).toBe(T.net);
    expect(num(ws.getCell(`J${r}`).value)).toBe(T.gross);
    expect(num(ws.getCell(`L${r}`).value)).toBeCloseTo(T.amount, 2);
  });

  it('CI Silao con fórmulas SUM(G19:G19)', async () => {
    const ws = await sheet((await fillTaggedTemplate(fx('ci_template_silao_formulas.xlsx'), doc, now)).bytes);
    const r = await rowWith(ws, /SUBTOTAL/);
    expect(r).toBe(22);
    expect(num(ws.getCell(`G${r}`).value)).toBe(T.pieces);
    expect(num(ws.getCell(`I${r}`).value)).toBe(T.net);
    expect(num(ws.getCell(`J${r}`).value)).toBe(T.gross);
    expect(num(ws.getCell(`L${r}`).value)).toBeCloseTo(T.amount, 1);
  });

  it('Etiquetas CSV: un renglón por parte con sus propios datos', () => {
    const rows = parseCsv(new TextDecoder().decode(fillCsvTemplate(fx('label_template_slp.csv'), doc, now).bytes));
    expect(rows.slice(17).map((r) => [r[0], r[2], r[7], r[8]])).toEqual([
      ['1', '85703656', '10', '24'],
      ['2', '86798910', '8', '32'],
      ['3', '86798911', '6', '32'],
    ]);
  });
});

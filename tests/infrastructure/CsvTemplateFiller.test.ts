// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PackingListDoc, PackingListLine } from '@infrastructure/docs/PackingListGenerator';
import { csvTemplateHasTags, fillCsvTemplate, parseCsv, serializeCsv } from '@infrastructure/docs/CsvTemplateFiller';
import { findGmLabelSpec, parseGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { docFileName } from '@infrastructure/docs/DocFileNames';

const fx = (n: string) => readFileSync(resolve(__dirname, '../fixtures', n));
const TPL = fx('label_template_slp.csv');
const EX_SLP = fx('label_example_slp.csv').toString('utf8');
const EX_SILAO = fx('label_example_silao.csv').toString('utf8');
const codeList = fx('code_list.xlsx');
const SPECS = parseGmLabelSpecs(codeList.buffer.slice(codeList.byteOffset, codeList.byteOffset + codeList.byteLength) as ArrayBuffer);

const ln = (o: Partial<PackingListLine>): PackingListLine => ({
  partCode: '',
  easCode: '',
  lizhongCode: '',
  pieces: 0,
  pallets: null,
  piecesPerPallet: null,
  netKg: null,
  grossKg: null,
  unitPrice: null,
  amount: null,
  ...o,
});
const docOf = (invoiceNo: string, dest: string, lines: PackingListLine[]): PackingListDoc => ({
  invoiceNo,
  destinations: [dest],
  lines,
  missingData: [],
});

describe('hoja Etiquetas', () => {
  it('lee las especificaciones por destino y parte', () => {
    expect(SPECS.length).toBeGreaterThan(30);
    const slp = findGmLabelSpec(SPECS, '26456296', 'GM SAN LUIS P');
    expect(slp).toMatchObject({ poNumber: '3NZ2002M', packageStd: 25, grossKgPerPallet: 313 });
    const silao = findGmLabelSpec(SPECS, '85703656', 'GM SILAO');
    expect(silao).toMatchObject({ poNumber: '3NZ20021', packageStd: 24, grossKgPerPallet: 444 });
    // misma parte, otro destino → otros datos
    expect(findGmLabelSpec(SPECS, '26456296', 'GM BURTON MI')?.poNumber).toBe('43R2001F');
  });
});

describe('etiquetas CSV', () => {
  it('detecta etiquetas y arma el nombre', () => {
    expect(csvTemplateHasTags(TPL)).toBe(true);
    expect(docFileName('etiquetas', 'GMS261123', 'GMPTemplate_Label.csv')).toBe('GMS261123 Label.csv');
  });

  it('round-trip del parser respeta comillas y CRLF', () => {
    const t = TPL.toString('utf8');
    expect(serializeCsv(parseCsv(t))).toBe(t);
  });

  it('SLP sale idéntico al ejemplo real GMP261134', () => {
    const doc = docOf('GMP261132', 'GM SAN LUIS P', [
      ln({ partCode: '26456296', gmDestination: 'GM SAN LUIS P', pieces: 1400, pallets: 56, piecesPerPallet: 25, grossKg: 17528 }),
    ]);
    const res = fillCsvTemplate(TPL, doc, new Date(2026, 10, 30), {
      shipDate: new Date(2026, 10, 24),
      shipTime: '1300',
      labelSpecs: SPECS,
    });
    expect(res.unknownTags).toEqual([]);
    expect(res.missing).toEqual([]);
    expect(new TextDecoder().decode(res.bytes)).toBe(EX_SLP);
  });

  it('Silao: renglón de datos igual al ejemplo GMS261123', () => {
    const doc = docOf('GMS261123', 'GM SILAO', [
      ln({ partCode: '85703656', gmDestination: 'GM SILAO', pieces: 528, pallets: 22, piecesPerPallet: 24, grossKg: 9768 }),
    ]);
    const out = parseCsv(
      new TextDecoder().decode(
        fillCsvTemplate(TPL, doc, new Date(2026, 10, 30), { shipDate: new Date(2026, 10, 27), shipTime: '11:00', labelSpecs: SPECS }).bytes,
      ),
    );
    const ex = parseCsv(EX_SILAO);
    expect(out[1]?.[1]).toBe('GMS261123');
    expect(out[2]?.[1]).toBe('20261127-1100');
    const cols = [0, 1, 2, 3, 4, 6, 7, 8, 9, 21];
    expect(cols.map((c) => out[17]?.[c])).toEqual(cols.map((c) => ex[17]?.[c]));
  });

  it('2 partes → 2 renglones con consecutivo y tarimas por Package STD', () => {
    const doc = docOf('GMP261140', 'GM SAN LUIS P', [
      ln({ partCode: '26456296', gmDestination: 'GM SAN LUIS P', pieces: 700, pallets: 28, grossKg: 8764 }),
      ln({ partCode: '99999999', pieces: 100, pallets: 4, piecesPerPallet: 25, grossKg: 1200 }),
    ]);
    const res = fillCsvTemplate(TPL, doc, new Date(2026, 10, 30), { labelSpecs: SPECS, shipTime: '1300' });
    const rows = parseCsv(new TextDecoder().decode(res.bytes));
    expect(rows).toHaveLength(19);
    expect(rows[17]?.slice(0, 10)).toEqual(['1', 'I', '26456296', 'Y', '3NZ2002M', '', 'Pallet', '28', '25', '313']);
    // sin datos en la hoja: lo del plan; peso por tarima = bruto / tarimas
    expect(rows[18]?.slice(0, 10)).toEqual(['2', 'I', '99999999', 'Y', '', '', 'Pallet', '4', '25', '300']);
    expect(rows[2]?.[1]).toBe('20261130-1300');
    // la parte que no está en la hoja Etiquetas avisa que le falta el PO
    expect(res.missing).toEqual(['PO Number de 99999999']);
  });

  it('Package STD: manda la regla (Springhill 18, Ramos 24); Burton usa el de la hoja', () => {
    const run = (dest: string, part: string, pieces: number, grossKg: number | null) => {
      const doc = docOf('GMX1', dest, [ln({ partCode: part, gmDestination: dest, pieces, grossKg })]);
      const rows = parseCsv(new TextDecoder().decode(fillCsvTemplate(TPL, doc, new Date(2026, 10, 30), { labelSpecs: SPECS }).bytes));
      return rows[17]?.slice(4, 10);
    };
    // Springhill 85149605: hoja dice 12 → regla 18; peso por tarima = bruto del plan / tarimas
    expect(run('GM SPRINGHILL', '85149605', 36, 960)).toEqual(['43R20007', '', 'Pallet', '2', '18', '480']);
    // Ramos 86774355: hoja dice 16 → regla 24
    expect(run('RAMOS (GM)', '86774355', 48, 888)).toEqual(['3NZ20031', '', 'Pallet', '2', '24', '444']);
    // Springhill con STD igual a la hoja: peso de la hoja
    expect(run('GM SPRINGHILL', '42912320', 36, null)).toEqual(['43R20029', '', 'Pallet', '2', '18', '320']);
    // Burton: sin regla de piezas → hoja (15 pzs, 188 kg)
    expect(run('GM BURTON MI', '26456296', 30, null)).toEqual(['43R2001F', '', 'Pallet', '2', '15', '188']);
  });

  it('Silao: las columnas fijas de adentro (DOCK, MX ANDROID, F10DD…) se copian en cada parte', () => {
    const tpl = fx('label_template_silao.csv');
    const doc = docOf('GMS261123', 'GM SILAO', [
      ln({ partCode: '85703656', gmDestination: 'GM SILAO', pieces: 528, pallets: 22, grossKg: 11880 }),
      ln({ partCode: '86798910', gmDestination: 'GM SILAO', pieces: 512, pallets: 16, grossKg: 8640 }),
    ]);
    const res = fillCsvTemplate(tpl, doc, new Date(2026, 10, 30), {
      shipDate: new Date(2026, 10, 27),
      shipTime: '1100',
      labelSpecs: SPECS,
    });
    const rows = parseCsv(new TextDecoder().decode(res.bytes));
    const ex = parseCsv(EX_SILAO);
    // la primera parte sale idéntica al ejemplo real
    expect(rows[17]).toEqual(ex[17]);
    // la segunda: sus propios datos y las mismas columnas fijas
    expect(rows[18]?.slice(0, 10)).toEqual(['2', 'I', '86798910', 'Y', '3NZ20024', '', 'Pallet', '16', '32', '540']);
    expect(rows[18]?.slice(15)).toEqual(ex[17]?.slice(15));
    expect(res.missing).toEqual([]);
  });
});

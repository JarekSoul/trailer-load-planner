import { describe, expect, it } from 'vitest';
import { makeTagValues } from '@domain/shipping/DocTags';
import type { PackingListDoc, PackingListLine } from '@domain/shipping/PackingList';
import type { GmLabelSpec } from '@domain/shipping/GmLabelSpec';

const spec = {
  destination: 'SAN LUIS POTOSI', gmCode: 'GM SAN LUIS P', truckGroupKey: 'SAN_LUIS_POTOSI',
  partCode: '26456296', values: {}, packageStd: 25, grossKgPerPallet: 41,
} as GmLabelSpec;

const mk = (extra: Partial<PackingListLine>): PackingListDoc => ({
  invoiceNo: 'GMS261209',
  destinations: ['GM SAN LUIS P'],
  lines: [{
    gmDestination: 'GM SAN LUIS P', partCode: '26456296', easCode: '', lizhongCode: '', pieces: 1260, pallets: 42,
    piecesPerPallet: 30, netKg: 1000, grossKg: 1500, unitPrice: null, amount: null, ...extra,
  }],
  missingData: [],
});

describe('Etiquetas / CI con excepción de empaque', () => {
  it('con un solo renglón de empaque el Package STD y las tarimas son los reales (30 y 42)', () => {
    const doc = mk({ packaging: [{ pallets: 42, piecesPerPallet: 30 }] });
    const t = makeTagValues(doc, new Date('2026-12-09'), { labelSpecs: [spec] });
    expect(t.palletsOf(doc.lines[0]!)).toBe(42);
    expect(t.stdOf(doc.lines[0]!)).toBe(30);
    expect(t.grossPerPalletOf(doc.lines[0]!)).toBe(Math.round(1500 / 42));
  });

  it('sin excepción mantiene el estándar de la hoja (25) y recalcula las tarimas por piezas', () => {
    const doc = mk({ pieces: 1400, pallets: 56, piecesPerPallet: 25 });
    const t = makeTagValues(doc, new Date('2026-12-09'), { labelSpecs: [spec] });
    expect(t.stdOf(doc.lines[0]!)).toBe(25);
    expect(t.palletsOf(doc.lines[0]!)).toBe(56);
  });

  it('si el empaque de la excepción no cubre todas las piezas del renglón unido, el STD no es el de la excepción', () => {
    const doc = mk({ pieces: 2660, pallets: 98, packaging: [{ pallets: 42, piecesPerPallet: 30 }] });
    const t = makeTagValues(doc, new Date('2026-12-09'), { labelSpecs: [spec] });
    expect(t.stdOf(doc.lines[0]!)).toBe(25);
    expect(t.palletsOf(doc.lines[0]!)).toBe(98);
  });
});

// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findGmCodeEntry, parseGmCodeListFile, unitPriceFor } from '@infrastructure/edi/GmCodeListAdapter';
import { buildGmDailySummary } from '@infrastructure/edi/GmDailySummary';

const load = () => {
  const b = readFileSync('tests/fixtures/Lista_de_codigos_burton_2026-12-11.xlsx');
  return parseGmCodeListFile('Lista.xlsx', new Uint8Array(b).buffer);
};

describe('Burton usa los precios y códigos de service parts (bloque "Burton")', () => {
  it('marca los renglones del bloque Burton', () => {
    const e = load().filter((x) => x.partCode === '85046829');
    expect(e.map((x) => x.serviceParts ?? 'normal').sort()).toEqual(['BURTON', 'normal']);
  });

  it('Burton toma precio y EAS del bloque Burton', () => {
    const entries = load();
    expect(unitPriceFor(entries, '85046829', 'GM BURTON MI')).toBeCloseTo(209.291033, 6);
    expect(findGmCodeEntry(entries, '85046829', 'GM BURTON MI')?.easCode).toBe('1001220460');
    expect(unitPriceFor(entries, '86798910', 'BURTON')).toBeCloseTo(130.499624, 6);
  });

  it('los demás destinos siguen con los normales', () => {
    const entries = load();
    expect(unitPriceFor(entries, '85046829', 'GM FACTORY ZERO')).toBeCloseTo(204.291035, 6);
    expect(findGmCodeEntry(entries, '85046829', 'GM AUBURN HILLS')?.easCode).toBe('1001220424');
    expect(unitPriceFor(entries, '86798910', 'GM SILAO')).toBeCloseTo(117.02964656, 6);
  });

  it('una parte sin renglón Burton no toma el precio normal', () => {
    const entries = load().filter((x) => !(x.partCode === '85046829' && x.serviceParts));
    expect(unitPriceFor(entries, '85046829', 'GM BURTON MI')).toBeUndefined();
    expect(findGmCodeEntry(entries, '85046829', 'GM BURTON MI')?.easCode).toBe('1001220424');
  });

  it('el resumen del día de Burton usa EAS y precio de service parts', () => {
    const mk = (gm: string) => ({
      gmDestination: gm, partCode: '85046829', easCode: '', lizhongCode: '', pieces: 40,
      customer: 'GM LLC', easCustomerCode: 'PT000117', invoiceNo: '', trailerQty: 0,
    });
    const s = buildGmDailySummary({ date: '2026-12-11', rows: [mk('GM BURTON MI')], gmCodes: load() } as never);
    const l = s.destinations[0]!.lines[0]!;
    expect(l.easCode).toBe('1001220460');
    expect(l.unitPrice).toBeCloseTo(209.291033, 6);
  });
});

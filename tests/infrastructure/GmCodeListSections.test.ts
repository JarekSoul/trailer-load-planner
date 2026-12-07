// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findGmCodeEntry,
  parseGmCodeListFile,
  unitPriceFor,
} from '@infrastructure/edi/GmCodeListAdapter';
import { buildGmDailySummary } from '@infrastructure/edi/GmDailySummary';

const load = () => {
  const b = readFileSync('tests/fixtures/Lista_de_codigos_2026-12-07.xlsx');
  return parseGmCodeListFile('Lista.xlsx', new Uint8Array(b).buffer);
};

describe('Lista de códigos con bloques México / Estados Unidos', () => {
  it('lee los encabezados aunque estén en la fila 2 y marca el país de cada renglón', () => {
    const entries = load();
    const slp = entries.filter((e) => e.partCode === '26456296');
    expect(slp.map((e) => e.country).sort()).toEqual(['MX', 'US']);
    expect(slp.find((e) => e.country === 'MX')?.unitPrice).toBeCloseTo(84.49069492, 6);
    expect(slp.find((e) => e.country === 'US')?.unitPrice).toBeCloseTo(89.883718, 6);
  });

  it('destinos de México usan el precio de arriba y los de Estados Unidos el de abajo', () => {
    const entries = load();
    // San Luis Potosí (México): 84, no 89
    expect(unitPriceFor(entries, '26456296', 'GM SAN LUIS P')).toBeCloseTo(84.49069492, 6);
    // Silao (México) vs Auburn / Springhill (EU) para la misma parte
    expect(unitPriceFor(entries, '86798910', 'GM SILAO')).toBeCloseTo(117.02964656, 6);
    expect(unitPriceFor(entries, '86798910', 'GM AUBURN HILLS')).toBeCloseTo(124.499624, 6);
    // Arlington es EU aunque su parte también aparezca en el bloque de México
    expect(unitPriceFor(entries, '85117546', 'GM ARLINGTON')).toBeCloseTo(120.328527, 6);
    expect(findGmCodeEntry(entries, '85117546', 'GM ARLINGTON')?.country).toBe('US');
  });

  it('una parte que solo existe en el otro bloque no hereda ese precio (queda sin precio)', () => {
    const entries = load();
    // 85149605 solo está en el bloque de Estados Unidos
    expect(unitPriceFor(entries, '85149605', 'GM SPRINGHILL')).toBeCloseTo(303.415512, 6);
    expect(unitPriceFor(entries, '85149605', 'GM SAN LUIS P')).toBeUndefined();
  });

  it('el resumen del día usa el precio correcto por destino', () => {
    const entries = load();
    const mk = (gm: string, pieces: number) => ({
      gmDestination: gm,
      partCode: '26456296',
      easCode: '1001171950',
      lizhongCode: '10071-1775',
      pieces,
      customer: 'GMM',
      easCustomerCode: 'PT000118',
      invoiceNo: '',
      trailerQty: 0,
    });
    const s = buildGmDailySummary({
      date: '2026-12-07',
      rows: [mk('GM SAN LUIS P', 1400)],
      gmCodes: entries,
    } as never);
    const line = s.destinations[0]!.lines[0]!;
    expect(line.unitPrice).toBeCloseTo(84.49069492, 6);
    expect(line.amount).toBeCloseTo(84.49069492 * 1400, 2);
  });
});

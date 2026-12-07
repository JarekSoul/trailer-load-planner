import { describe, expect, it } from 'vitest';
import {
  diffEdiDemand,
  ediDiffSummary,
  ediForwardDetails,
  ediForwardNotice,
  mergeEdiDemandFromDay,
} from '@infrastructure/edi/EdiDemandDiff';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';

const o = (partCode: string, destinationName: string, pieces: number): EdiOrder => ({
  partCode,
  destinationName,
  destinationId: '',
  pieces,
});

describe('diffEdiDemand', () => {
  it('partes nuevas, quitadas y cambios de piezas por día', () => {
    const prev = {
      '20261201': [o('A', 'GM SILAO', 100), o('B', 'GM SILAO', 50)],
      '20261202': [o('A', 'GM SILAO', 80)],
    };
    const next = {
      '20261201': [o('A', 'GM SILAO', 120), o('C', 'GM RAMOS', 10)],
      '20261202': [o('A', 'GM SILAO', 80)],
    };
    const d = diffEdiDemand(prev, next);
    expect(d.addedParts).toEqual(['C → GM RAMOS']);
    expect(d.removedParts).toEqual(['B → GM SILAO']);
    expect(d.changes).toEqual([
      { day: '20261201', partCode: 'A', destination: 'GM SILAO', before: 100, after: 120 },
      { day: '20261201', partCode: 'B', destination: 'GM SILAO', before: 50, after: 0 },
      { day: '20261201', partCode: 'C', destination: 'GM RAMOS', before: 0, after: 10 },
    ]);
    expect(d.totalBefore).toBe(230);
    expect(d.totalAfter).toBe(210);
    expect(ediDiffSummary(d)).toBe('1 parte nueva, 1 quitada, 3 cambios de piezas (230 → 210 pzs)');
  });

  it('suma líneas repetidas de la misma parte/destino/día; sin EDI previo todo es nuevo', () => {
    const d = diffEdiDemand({}, { '20261201': [o('A', 'GM SILAO', 10), o('A', 'GM SILAO', 5)] });
    expect(d.changes).toEqual([{ day: '20261201', partCode: 'A', destination: 'GM SILAO', before: 0, after: 15 }]);
    expect(ediDiffSummary(diffEdiDemand({ x: [o('A', 'D', 1)] }, { x: [o('A', 'D', 1)] }))).toBe('Sin cambios de demanda');
  });
});

describe('Ronda 6 — mergeEdiDemandFromDay (de hoy en adelante)', () => {
  const prev = {
    '20260915': [o('OLD', 'GM', 1)],
    '20261201': [o('A', 'GM', 100)],
    '20261202': [o('A', 'GM', 200)],
    '20261203': [o('A', 'GM', 300)],
  };
  const next = { '20261201': [o('A', 'GM', 999)], '20261203': [o('A', 'GM', 30)] };

  it('hoy en adelante = EDI nuevo (lo que no viene se va); antes = historial; poda > 62 días', () => {
    expect(mergeEdiDemandFromDay(prev, next, '20261202')).toEqual({
      '20261201': [o('A', 'GM', 100)],
      '20261203': [o('A', 'GM', 30)],
    });
  });

  it('sin EDI previo toma también los días anteriores del archivo', () => {
    expect(mergeEdiDemandFromDay({}, next, '20261202')).toEqual(next);
  });

  it('aviso y detalle: solo de hoy en adelante, primero lo que bajó', () => {
    const merged = mergeEdiDemandFromDay(prev, next, '20261202');
    const d = diffEdiDemand(prev, merged);
    expect(ediForwardNotice(d, '20261202')).toBe(
      'Se actualizó la demanda de HOY en adelante: GM A hoy: 200 pzs → 0; GM A 03/12: 300 pzs → 30. ' +
        'Lo ya acomodado no se tocó: lo que quedó sin demanda se ve como "sobra"; quítalo a mano si ya no se envía.',
    );
    expect(ediForwardDetails(d, '20261202')).toBe('Bajaron o ya no vienen: hoy A → GM: 200 → 0 pzs; 03/12 A → GM: 300 → 30 pzs');
    expect(ediForwardNotice(diffEdiDemand(next, next), '20261202')).toContain('sin cambios');
  });
});

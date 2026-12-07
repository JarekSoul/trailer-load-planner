import { describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/index';
import { filterRejectedDemand } from '@presentation/components/shared/ediRejections';

const o = (partCode: string, destinationId: string, pieces: number): EdiOrder => ({
  partCode,
  destinationId,
  destinationName: destinationId,
  pieces,
});

describe('filterRejectedDemand', () => {
  test('quita de todas las fechas los pedidos rechazados (parte + destino)', () => {
    const demand = {
      '20261201': [o('A', 'gm-silao', 100), o('B', 'gm-silao', 50)],
      '20261203': [o('A', 'gm-silao', 30), o('A', 'gm-ramos', 20)],
    };
    expect(filterRejectedDemand(demand, new Set(['A|||gm-silao']))).toEqual({
      '20261201': [o('B', 'gm-silao', 50)],
      '20261203': [o('A', 'gm-ramos', 20)],
    });
  });

  test('sin rechazos regresa lo mismo', () => {
    const demand = { '20261201': [o('A', 'gm-silao', 100)] };
    expect(filterRejectedDemand(demand, new Set())).toBe(demand);
  });
});

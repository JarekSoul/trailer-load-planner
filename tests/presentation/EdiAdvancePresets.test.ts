import { describe, expect, test } from 'vitest';
import { advancePresets, nTrucksPieces } from '@presentation/components/shared/ediAdvancePresets';

// San Luis Potosí: 1,400 pzs por camión.
describe('advancePresets', () => {
  test('sin nada hoy: medio = 700, completo = 1,400, 2 camiones = 2,800', () => {
    expect(advancePresets(0, 1400, 10000)).toEqual({ half: 700, full: 1400, two: 2800 });
  });

  test('hoy 200: medio = 500 (a 700), completo = 1,200, 2 camiones = 2,600', () => {
    expect(advancePresets(200, 1400, 10000)).toEqual({ half: 500, full: 1200, two: 2600 });
  });

  test('hoy 900: el siguiente medio camión es el camión completo → no se repite', () => {
    expect(advancePresets(900, 1400, 10000)).toEqual({ full: 500, two: 1900 });
  });

  test('hoy justo un camión: medio = 700, completo = otro camión', () => {
    expect(advancePresets(1400, 1400, 10000)).toEqual({ half: 700, full: 1400, two: 2800 });
  });

  test('se topa en lo disponible y no repite valores topados', () => {
    expect(advancePresets(200, 1400, 1000)).toEqual({ half: 500, full: 1000 });
    expect(advancePresets(0, 1400, 300)).toEqual({ full: 300 });
  });

  test('sin capacidad conocida o sin disponible: ninguno', () => {
    expect(advancePresets(200, 0, 1000)).toEqual({});
    expect(advancePresets(200, 1400, 0)).toEqual({});
  });
});

describe('nTrucksPieces', () => {
  test('N camiones = completo + (N − 1) × capacidad', () => {
    expect(nTrucksPieces(200, 1400, 100000, 3)).toBe(1200 + 2 * 1400);
    expect(nTrucksPieces(0, 1400, 100000, 5)).toBe(7000);
  });

  test('se topa en lo disponible', () => {
    expect(nTrucksPieces(200, 1400, 3000, 4)).toBe(3000);
  });

  test('N menor que 3, no entero o sin capacidad: undefined', () => {
    expect(nTrucksPieces(0, 1400, 10000, 2)).toBeUndefined();
    expect(nTrucksPieces(0, 1400, 10000, 3.5)).toBeUndefined();
    expect(nTrucksPieces(0, 0, 10000, 3)).toBeUndefined();
  });
});

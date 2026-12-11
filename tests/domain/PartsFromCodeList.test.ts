import { describe, expect, it } from 'vitest';
import { missingPartsFromCodeList, type GmCodeEntry } from '@domain/shipping/GmCodes';

const e = (partCode: string, easCode: string, pallets?: number, pieces?: number, country?: 'MX' | 'US'): GmCodeEntry => ({
  easCode, partCode, lizhongCode: '', destinationKey: 'GM SILAO', realDestination: 'SILAO',
  palletsPerTrailer: pallets, piecesPerTrailer: pieces, country,
});

describe('missingPartsFromCodeList', () => {
  it('agrega las partes que faltan con su código EAS como descripción y su regla de llenado', () => {
    const r = missingPartsFromCodeList([e('86798911', '1001182329', 32, 1024), e('85703656', '1001220490', 22, 528)], ['85703656']);
    expect(r.parts).toEqual([{ code: '86798911', description: '1001182329', palletsPerFullTrailer: 32, piecesPerFullTrailer: 1024 }]);
    expect(r.skipped).toEqual([]);
  });

  it('compara sin importar mayúsculas ni espacios y no duplica una parte repetida en varios destinos', () => {
    const r = missingPartsFromCodeList([e(' ab1 ', 'E1', 10, 100, 'MX'), e('AB1', 'E1', 10, 100, 'US'), e('cd2', 'E2', 5, 50)], ['CD2 ']);
    expect(r.parts.map((p) => p.code)).toEqual(['ab1']);
  });

  it('no inventa la regla: las partes sin tarimas/piezas se reportan como omitidas', () => {
    const r = missingPartsFromCodeList([e('X1', 'E9'), e('X2', 'E8', 0, 100)], []);
    expect(r.parts).toEqual([]);
    expect(r.skipped).toEqual(['X1', 'X2']);
  });

  it('toma la regla de la primera fila que la traiga si la primera no la tiene', () => {
    const r = missingPartsFromCodeList([e('P', 'E', undefined, undefined, 'MX'), e('P', 'E', 20, 400, 'US')], []);
    expect(r.parts[0]).toMatchObject({ code: 'P', palletsPerFullTrailer: 20, piecesPerFullTrailer: 400 });
  });
});

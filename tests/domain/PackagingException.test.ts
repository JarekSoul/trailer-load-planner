import { describe, expect, it } from 'vitest';
import {
  describeSplits,
  findPackagingException,
  splitsPallets,
  splitsPieces,
  validateSplits,
  type PackagingException,
} from '@domain/shipping/PackagingException';

describe('PackagingException (dominio)', () => {
  it('42 tarimas de 30 son 1,260 piezas y 42 tarimas', () => {
    const splits = [{ pallets: 42, piecesPerPallet: 30 }];
    expect(splitsPieces(splits)).toBe(1260);
    expect(splitsPallets(splits)).toBe(42);
  });

  it('dos renglones suman piezas y tarimas por separado (20x25 + 22x30)', () => {
    const splits = [
      { pallets: 20, piecesPerPallet: 25 },
      { pallets: 22, piecesPerPallet: 30 },
    ];
    expect(splitsPieces(splits)).toBe(500 + 660);
    expect(splitsPallets(splits)).toBe(42);
    expect(describeSplits(splits)).toBe('20×25 + 22×30');
  });

  it('describe un solo renglón como 42×30', () => {
    expect(describeSplits([{ pallets: 42, piecesPerPallet: 30 }])).toBe('42×30');
  });

  it('rechaza renglones vacíos, con cero o con decimales en tarimas', () => {
    expect(validateSplits([])).not.toBeNull();
    expect(validateSplits([{ pallets: 0, piecesPerPallet: 30 }])).not.toBeNull();
    expect(validateSplits([{ pallets: 4.5, piecesPerPallet: 30 }])).not.toBeNull();
    expect(validateSplits([{ pallets: 4, piecesPerPallet: 0 }])).not.toBeNull();
    expect(validateSplits([{ pallets: 4, piecesPerPallet: 27.5 }])).not.toBeNull();
    expect(validateSplits([{ pallets: 42, piecesPerPallet: 30 }])).toBeNull();
  });

  it('encuentra la excepción por fecha, parte, destino y camión; otro camión no la hereda', () => {
    const ex: PackagingException = {
      date: '2026-12-09',
      partCode: '26456296',
      gmDestination: 'GM SAN LUIS P',
      truckIndex: 1,
      splits: [{ pallets: 42, piecesPerPallet: 30 }],
    };
    expect(findPackagingException([ex], '2026-12-09', '26456296', 'GM SAN LUIS P', 1)).toBe(ex);
    expect(findPackagingException([ex], '2026-12-09', '26456296', 'GM SAN LUIS P', 0)).toBeUndefined();
    expect(findPackagingException([ex], '2026-12-10', '26456296', 'GM SAN LUIS P', 1)).toBeUndefined();
    expect(findPackagingException([ex], '2026-12-09', ' 26456296 ', 'gm san luis p', 1)).toBe(ex);
  });
});

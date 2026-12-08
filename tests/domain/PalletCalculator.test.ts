import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRAILER_TYPES,
  DomainError,
  InvalidFillRuleError,
  PalletCalculator,
  type PartNumber,
} from '@domain/index';

const trailer53 = DEFAULT_TRAILER_TYPES[0]!;

const part26: PartNumber = {
  code: 'NP-4471',
  description: 'Soporte lateral',
  color: '#2563eb',
  fillRule: {
    palletsPerFullTrailer: 26,
    piecesPerFullTrailer: 13000,
    stackable: false,
  },
};

describe('PalletCalculator', () => {
  it('calcula piezas por tarima correctamente (13,000 / 26 = 500)', () => {
    expect(PalletCalculator.piecesPerPallet(part26.fillRule)).toBe(500);
  });

  it('calcula 8,200 piezas como 17 tarimas con la última incompleta de 200 piezas', () => {
    const needed = PalletCalculator.palletsNeeded(8200, part26.fillRule);
    expect(needed).toBe(17);

    const pallets = PalletCalculator.createPalletsForPart({
      part: part26,
      pieces: 8200,
      destinationId: 'saltillo',
      trailerType: trailer53,
    });

    expect(pallets).toHaveLength(17);
    expect(pallets[0]!.pieces).toBe(500);
    expect(pallets[15]!.pieces).toBe(500);
    expect(pallets[16]!.pieces).toBe(200);
    expect(PalletCalculator.isIncompletePallet(pallets[0]!, part26.fillRule)).toBe(false);
    expect(PalletCalculator.isIncompletePallet(pallets[16]!, part26.fillRule)).toBe(true);
    expect(pallets[0]!.occupancy).toBeCloseTo(1 / 26, 6);
  });

  it('devuelve 0 tarimas para 0 piezas', () => {
    expect(PalletCalculator.palletsNeeded(0, part26.fillRule)).toBe(0);
    expect(
      PalletCalculator.createPalletsForPart({
        part: part26,
        pieces: 0,
        destinationId: 'saltillo',
        trailerType: trailer53,
      }),
    ).toEqual([]);
  });

  it('calcula largo visual inversamente proporcional a tarimas por trailer', () => {
    const dims20 = PalletCalculator.palletVisualDimensionsIn(
      { palletsPerFullTrailer: 20, piecesPerFullTrailer: 10000, stackable: false },
      trailer53,
    );
    const dims30 = PalletCalculator.palletVisualDimensionsIn(
      { palletsPerFullTrailer: 30, piecesPerFullTrailer: 15000, stackable: false },
      trailer53,
    );

    expect(dims20.lengthIn).toBeGreaterThan(dims30.lengthIn);
    expect(dims20.lengthIn).toBeCloseTo(636 / 10, 5);
    expect(dims30.lengthIn).toBeCloseTo(636 / 15, 5);
  });

  it('usa overrideDims cuando están definidas', () => {
    const rule = {
      palletsPerFullTrailer: 26,
      piecesPerFullTrailer: 13000,
      stackable: false,
      overrideDims: { lengthIn: 48, widthIn: 40 },
    };
    expect(PalletCalculator.palletVisualDimensionsIn(rule, trailer53)).toEqual({
      lengthIn: 48,
      widthIn: 40,
    });
    expect(PalletCalculator.palletOccupancy(rule, trailer53)).toBeCloseTo(48 / (636 * 2), 6);
  });

  it('reduce a la mitad la ocupación de piso cuando es apilable (doble estiba)', () => {
    const stackableOcc = PalletCalculator.palletOccupancy(
      { ...part26.fillRule, stackable: true },
      trailer53,
    );
    expect(stackableOcc).toBeCloseTo(1 / 52, 6);
  });

  it('lanza error con piezas negativas o regla inválida', () => {
    expect(() => PalletCalculator.palletsNeeded(-10, part26.fillRule)).toThrow(DomainError);
    expect(() =>
      PalletCalculator.piecesPerPallet({
        palletsPerFullTrailer: 0,
        piecesPerFullTrailer: 1000,
        stackable: false,
      }),
    ).toThrow(InvalidFillRuleError);
  });
});

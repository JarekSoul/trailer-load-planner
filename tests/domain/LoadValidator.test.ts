import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRAILER_TYPES,
  DestinationNotAllowedError,
  Dimensions,
  DomainError,
  InvalidFillRuleError,
  LoadValidator,
  Occupancy,
  OccupancyCalculator,
  OverCapacityError,
  PalletCalculator,
  TooManyDestinationsError,
  type LoadPlan,
  type PartNumber,
  type Trailer,
} from '@domain/index';

const trailer53 = DEFAULT_TRAILER_TYPES[0]!;

const partA: PartNumber = {
  code: 'NP-4471',
  description: 'Parte A',
  color: '#2563eb',
  fillRule: {
    palletsPerFullTrailer: 26,
    piecesPerFullTrailer: 13000,
    stackable: false,
  },
};

const partB: PartNumber = {
  code: 'NP-8820',
  description: 'Parte B',
  color: '#16a34a',
  fillRule: {
    palletsPerFullTrailer: 20,
    piecesPerFullTrailer: 8000,
    stackable: false,
  },
  allowedDestinations: ['saltillo', 'laredo'],
};

const partsByCode = new Map<string, PartNumber>([
  [partA.code, partA],
  [partB.code, partB],
]);

describe('OccupancyCalculator & LoadValidator', () => {
  it('calcula ocupación combinada y tarimas restantes para un número de parte', () => {
    const palletsA = PalletCalculator.createPalletsForPart({
      part: partA,
      pieces: 6500, // 13 tarimas = 50%
      destinationId: 'saltillo',
      trailerType: trailer53,
    });
    const palletsB = PalletCalculator.createPalletsForPart({
      part: partB,
      pieces: 2000, // 5 tarimas = 25%
      destinationId: 'laredo',
      trailerType: trailer53,
    });

    const trailer: Trailer = {
      id: 'Camión 1',
      typeId: trailer53.id,
      destinationIds: ['saltillo', 'laredo'],
      pallets: [...palletsA, ...palletsB],
    };

    const occ = OccupancyCalculator.calculateTrailerOccupancy(trailer, partsByCode, trailer53);
    expect(occ).toBeCloseTo(0.75, 6);

    const remainingA = OccupancyCalculator.remainingCapacityForPart(occ, partA, trailer53);
    expect(remainingA.additionalPallets).toBe(6); // floor(0.25 / (1/26)) = 6
  });

  it('lanza OverCapacityError cuando la ocupación pasa del 100%', () => {
    const pallets = PalletCalculator.createPalletsForPart({
      part: partA,
      pieces: 13500, // 27 tarimas > 26
      destinationId: 'saltillo',
      trailerType: trailer53,
    });

    const trailer: Trailer = {
      id: 'Camión 1',
      typeId: trailer53.id,
      destinationIds: ['saltillo'],
      pallets,
    };

    expect(() => LoadValidator.assertTrailerValid(trailer, trailer53, partsByCode)).toThrow(
      OverCapacityError,
    );

    const result = LoadValidator.validateTrailer(trailer, trailer53, partsByCode);
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === 'OVER_CAPACITY')).toBe(true);
  });

  it('lanza TooManyDestinationsError cuando un trailer tiene 3 destinos', () => {
    const trailer: Trailer = {
      id: 'Camión 1',
      typeId: trailer53.id,
      destinationIds: ['saltillo', 'laredo', 'monterrey'],
      pallets: [
        ...PalletCalculator.createPalletsForPart({
          part: partA,
          pieces: 500,
          destinationId: 'saltillo',
          trailerType: trailer53,
        }),
        ...PalletCalculator.createPalletsForPart({
          part: partA,
          pieces: 500,
          destinationId: 'laredo',
          trailerType: trailer53,
        }),
        ...PalletCalculator.createPalletsForPart({
          part: partA,
          pieces: 500,
          destinationId: 'monterrey',
          trailerType: trailer53,
        }),
      ],
    };

    expect(() => LoadValidator.assertTrailerValid(trailer, trailer53, partsByCode)).toThrow(
      TooManyDestinationsError,
    );
  });

  it('lanza DestinationNotAllowedError si un número de parte va a un destino no permitido', () => {
    const trailer: Trailer = {
      id: 'Camión 1',
      typeId: trailer53.id,
      destinationIds: ['monterrey'],
      pallets: PalletCalculator.createPalletsForPart({
        part: partB,
        pieces: 400,
        destinationId: 'monterrey',
        trailerType: trailer53,
      }),
    };

    expect(() => LoadValidator.assertTrailerValid(trailer, trailer53, partsByCode)).toThrow(
      DestinationNotAllowedError,
    );
  });

  it('valida LoadPlan completo, tipo desconocido y value objects Occupancy/Dimensions', () => {
    const occ = Occupancy.fromFraction(0.75);
    expect(occ.percentage).toBe(75);
    expect(occ.isOverCapacity).toBe(false);
    expect(occ.remainingFraction).toBeCloseTo(0.25, 6);
    expect(occ.formatPercent()).toBe('75 %');
    expect(Occupancy.fromFraction(0.333).formatPercent()).toBe('33.3 %');
    expect(() => Occupancy.fromFraction(-0.1)).toThrow(DomainError);

    expect(() => Dimensions.create(0, 40)).toThrow(InvalidFillRuleError);
    expect(OccupancyCalculator.calculatePartOccupancy(0, partA, trailer53)).toBe(0);
    expect(OccupancyCalculator.calculatePartOccupancy(500, partA, trailer53)).toBeCloseTo(
      1 / 26,
      6,
    );

    const plan: LoadPlan = {
      id: 'p1',
      date: '2026-11-25',
      trailers: [
        {
          id: 'Camión 1',
          typeId: trailer53.id,
          destinationIds: ['saltillo'],
          pallets: PalletCalculator.createPalletsForPart({
            part: partA,
            pieces: 500,
            destinationId: 'saltillo',
            trailerType: trailer53,
          }),
        },
      ],
      unassigned: [],
    };

    const trailerTypesById = new Map([[trailer53.id, trailer53]]);
    expect(LoadValidator.validateLoadPlan(plan, trailerTypesById, partsByCode).valid).toBe(true);
    expect(() =>
      LoadValidator.assertLoadPlanValid(plan, trailerTypesById, partsByCode),
    ).not.toThrow();

    const occObj = OccupancyCalculator.getTrailerOccupancyObject(
      plan.trailers[0]!,
      partsByCode,
      trailer53,
    );
    expect(occObj.fraction).toBeCloseTo(1 / 26, 6);

    const badTypePlan: LoadPlan = {
      ...plan,
      trailers: [{ ...plan.trailers[0]!, typeId: 'NO_EXISTE' }],
    };
    const badRes = LoadValidator.validateLoadPlan(badTypePlan, trailerTypesById, partsByCode);
    expect(badRes.valid).toBe(false);
    expect(badRes.issues[0]?.code).toBe('UNKNOWN_TRAILER_TYPE');
    expect(() =>
      LoadValidator.assertLoadPlanValid(badTypePlan, trailerTypesById, partsByCode),
    ).toThrow(DomainError);
  });
});

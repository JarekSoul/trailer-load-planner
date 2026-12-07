import { describe, expect, it } from 'vitest';
import {
  AddPartToTrailerUseCase,
  InspectTrailerUseCase,
  PreviewPartAdditionUseCase,
  RemovePalletOrGroupUseCase,
} from '@application/use-cases';
import {
  DEFAULT_TRAILER_TYPES,
  type Destination,
  type PartNumber,
  type Trailer,
} from '@domain/entities';
import { OverCapacityError } from '@domain/errors';

const trailer53 = DEFAULT_TRAILER_TYPES[0]!;

const partA: PartNumber = {
  code: 'NP-4471',
  description: 'Soporte frontal',
  color: '#2563eb',
  fillRule: {
    palletsPerFullTrailer: 26,
    piecesPerFullTrailer: 13000,
    stackable: false,
  },
};

const partsByCode = new Map([[partA.code, partA]]);
const destinationsById = new Map<string, Destination>([
  ['saltillo', { id: 'saltillo', name: 'Saltillo', unloadOrder: 1 }],
  ['laredo', { id: 'laredo', name: 'Laredo', unloadOrder: 2 }],
]);

describe('AddPartToTrailer & Trailer inspection use cases', () => {
  it('agrega piezas calculando tarimas, genera vista previa y permite quitar', () => {
    const addUc = new AddPartToTrailerUseCase();
    const previewUc = new PreviewPartAdditionUseCase();
    const inspectUc = new InspectTrailerUseCase();
    const removeUc = new RemovePalletOrGroupUseCase();

    const emptyTrailer: Trailer = {
      id: 'Camión 1',
      typeId: trailer53.id,
      destinationIds: [],
      pallets: [],
    };

    const preview = previewUc.execute({
      trailer: emptyTrailer,
      trailerType: trailer53,
      part: partA,
      pieces: 8000,
      destinationId: 'saltillo',
      partsByCode,
    });
    expect(preview.palletsNeeded).toBe(16);
    expect(preview.wouldOverfill).toBe(false);

    const added = addUc.execute({
      trailer: emptyTrailer,
      trailerType: trailer53,
      part: partA,
      pieces: 8000,
      destinationId: 'saltillo',
      partsByCode,
      idSeed: 'test',
    });

    expect(added.addedPallets).toHaveLength(16);
    expect(added.validation.valid).toBe(true);

    const summary = inspectUc.summarize({
      trailer: added.trailer,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
    });
    expect(summary.equivalentPositions).toBe(16);
    expect(summary.occupancyPercent).toBeCloseTo((16 / 26) * 100, 1);

    const remaining = inspectUc.remainingForPart({
      trailer: added.trailer,
      trailerType: trailer53,
      part: partA,
      partsByCode,
    });
    expect(remaining.additionalPallets).toBe(10);

    const cleared = removeUc.removeByPartAndDestination(added.trailer, 'NP-4471', 'saltillo');
    expect(cleared.pallets).toHaveLength(0);
    expect(cleared.destinationIds).toHaveLength(0);
  });

  it('lanza OverCapacityError en modo estricto si excede el 100%', () => {
    const addUc = new AddPartToTrailerUseCase();
    const emptyTrailer: Trailer = {
      id: 'Camión 1',
      typeId: trailer53.id,
      destinationIds: [],
      pallets: [],
    };

    expect(() =>
      addUc.execute({
        trailer: emptyTrailer,
        trailerType: trailer53,
        part: partA,
        pieces: 14000,
        destinationId: 'saltillo',
        partsByCode,
        strict: true,
      }),
    ).toThrow(OverCapacityError);
  });
});

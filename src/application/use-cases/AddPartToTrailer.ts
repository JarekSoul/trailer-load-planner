import type { Destination, Pallet, PartNumber, Trailer, TrailerType } from '@domain/entities';
import {
  LoadValidator,
  OccupancyCalculator,
  OCCUPANCY_EPSILON,
  PalletCalculator,
  type TrailerValidationResult,
} from '@domain/index';
import type {
  PalletDisplayDTO,
  PreviewAdditionResultDTO,
  RemainingForPartDTO,
  TrailerSummaryDTO,
} from '../dto';

export interface AddPartToTrailerInput {
  trailer: Trailer;
  trailerType: TrailerType;
  part: PartNumber;
  pieces: number;
  destinationId: string;
  partsByCode: Map<string, PartNumber>;
  strict?: boolean;
  idSeed?: string;
}

export interface AddPartToTrailerOutput {
  trailer: Trailer;
  addedPallets: Pallet[];
  validation: TrailerValidationResult;
}

export class AddPartToTrailerUseCase {
  execute(input: AddPartToTrailerInput): AddPartToTrailerOutput {
    const {
      trailer,
      trailerType,
      part,
      pieces,
      destinationId,
      partsByCode,
      strict = false,
      idSeed = `${Date.now()}`,
    } = input;

    const newPallets = PalletCalculator.createPalletsForPart({
      part,
      pieces,
      destinationId,
      trailerType,
      idGenerator: (idx) => `p-${part.code}-${destinationId}-${idSeed}-${idx + 1}`,
    });

    const startSlot = trailer.pallets.length;
    const slottedPallets = newPallets.map((p, idx) => ({
      ...p,
      slotIndex: startSlot + idx,
    }));

    const nextDestinationIds = trailer.destinationIds.includes(destinationId)
      ? [...trailer.destinationIds]
      : [...trailer.destinationIds, destinationId];

    const updatedTrailer: Trailer = {
      ...trailer,
      destinationIds: nextDestinationIds,
      pallets: [...trailer.pallets, ...slottedPallets],
    };

    const nextPartsMap = new Map(partsByCode);
    nextPartsMap.set(part.code, part);

    if (strict) {
      LoadValidator.assertTrailerValid(updatedTrailer, trailerType, nextPartsMap);
    }

    const validation = LoadValidator.validateTrailer(updatedTrailer, trailerType, nextPartsMap);

    return {
      trailer: updatedTrailer,
      addedPallets: slottedPallets,
      validation,
    };
  }
}

export class RemovePalletOrGroupUseCase {
  removeByPartAndDestination(
    trailer: Trailer,
    partCode: string,
    destinationId: string,
  ): Trailer {
    const remainingPallets = trailer.pallets
      .filter((p) => !(p.partCode === partCode && p.destinationId === destinationId))
      .map((p, idx) => ({ ...p, slotIndex: idx }));

    const activeDests = Array.from(new Set(remainingPallets.map((p) => p.destinationId)));
    return {
      ...trailer,
      destinationIds: activeDests,
      pallets: remainingPallets,
    };
  }

  removePalletById(trailer: Trailer, palletId: string): Trailer {
    const remainingPallets = trailer.pallets
      .filter((p) => p.id !== palletId)
      .map((p, idx) => ({ ...p, slotIndex: idx }));

    const activeDests = Array.from(new Set(remainingPallets.map((p) => p.destinationId)));
    return {
      ...trailer,
      destinationIds: activeDests,
      pallets: remainingPallets,
    };
  }
}

export class PreviewPartAdditionUseCase {
  execute(params: {
    trailer: Trailer;
    trailerType: TrailerType;
    part: PartNumber;
    pieces: number;
    destinationId: string;
    partsByCode: Map<string, PartNumber>;
  }): PreviewAdditionResultDTO {
    const { trailer, trailerType, part, pieces, destinationId, partsByCode } = params;
    const currentOcc = OccupancyCalculator.calculateTrailerOccupancy(
      trailer,
      partsByCode,
      trailerType,
    );

    if (!Number.isFinite(pieces) || pieces <= 0) {
      return {
        palletsNeeded: 0,
        piecesPerPallet: PalletCalculator.piecesPerPallet(part.fillRule),
        addedOccupancy: 0,
        addedOccupancyPercent: 0,
        projectedOccupancy: currentOcc,
        projectedOccupancyPercent: Math.round(currentOcc * 1000) / 10,
        wouldOverfill: currentOcc > 1 + OCCUPANCY_EPSILON,
        wouldExceedDestinations: false,
        previewPallets: [],
      };
    }

    const perPallet = PalletCalculator.piecesPerPallet(part.fillRule);
    const dims = PalletCalculator.palletVisualDimensionsIn(part.fillRule, trailerType);
    const created = PalletCalculator.createPalletsForPart({
      part,
      pieces,
      destinationId,
      trailerType,
    });

    const addedOcc = created.reduce((sum, p) => sum + p.occupancy, 0);
    const projectedOcc = currentOcc + addedOcc;
    const currentDests = LoadValidator.collectTrailerDestinationIds(trailer);
    const nextDestCount =
      destinationId && !currentDests.includes(destinationId)
        ? currentDests.length + 1
        : currentDests.length;

    return {
      palletsNeeded: created.length,
      piecesPerPallet: perPallet,
      addedOccupancy: addedOcc,
      addedOccupancyPercent: Math.round(addedOcc * 1000) / 10,
      projectedOccupancy: projectedOcc,
      projectedOccupancyPercent: Math.round(projectedOcc * 1000) / 10,
      wouldOverfill: projectedOcc > 1 + OCCUPANCY_EPSILON,
      wouldExceedDestinations: nextDestCount > trailerType.maxDestinations,
      previewPallets: created.map((p) => ({
        pieces: p.pieces,
        isIncomplete: PalletCalculator.isIncompletePallet(p, part.fillRule),
        occupancy: p.occupancy,
        lengthIn: dims.lengthIn,
        widthIn: dims.widthIn,
      })),
    };
  }
}

export class InspectTrailerUseCase {
  summarize(params: {
    trailer: Trailer;
    trailerType: TrailerType;
    partsByCode: Map<string, PartNumber>;
    destinationsById: Map<string, Destination>;
    referencePositionsTotal?: number;
  }): TrailerSummaryDTO {
    const {
      trailer,
      trailerType,
      partsByCode,
      destinationsById,
      referencePositionsTotal = 26,
    } = params;

    const validation = LoadValidator.validateTrailer(trailer, trailerType, partsByCode);
    const occupancyPercent = Math.round(validation.occupancy * 1000) / 10;

    // Si hay una sola parte dominante, usar su tarimasPorTrailer como referencia de posiciones; sino 26
    const firstPart = trailer.pallets[0] ? partsByCode.get(trailer.pallets[0].partCode) : undefined;
    const sameRule =
      firstPart &&
      trailer.pallets.every((p) => p.partCode === firstPart.code);
    const effectiveReference = sameRule
      ? firstPart.fillRule.palletsPerFullTrailer * (firstPart.fillRule.stackable ? 2 : 1)
      : referencePositionsTotal;

    const equivalentPositions = OccupancyCalculator.calculateEquivalentPositions(
      validation.occupancy,
      effectiveReference,
    );

    const pallets: PalletDisplayDTO[] = trailer.pallets.map((pallet) => {
      const part = partsByCode.get(pallet.partCode);
      const dest = destinationsById.get(pallet.destinationId);

      if (!part) {
        return {
          pallet,
          partDescription: pallet.partCode,
          color: '#64748b',
          destinationName: dest?.name ?? pallet.destinationId,
          lengthIn: trailerType.lengthIn / 13,
          widthIn: trailerType.widthIn / Math.max(1, trailerType.palletsWide),
          isIncomplete: false,
          piecesPerFullPallet: pallet.pieces,
          stackable: false,
          occupancyPercent: Math.round(pallet.occupancy * 1000) / 10,
        };
      }

      const dims = PalletCalculator.palletVisualDimensionsIn(part.fillRule, trailerType);
      const occ = PalletCalculator.palletOccupancy(part.fillRule, trailerType);
      const perPallet = PalletCalculator.piecesPerPallet(part.fillRule);

      return {
        pallet: { ...pallet, occupancy: occ },
        partDescription: part.description,
        color: part.color,
        destinationName: dest?.name ?? pallet.destinationId,
        lengthIn: dims.lengthIn,
        widthIn: dims.widthIn,
        isIncomplete: PalletCalculator.isIncompletePallet(pallet, part.fillRule),
        piecesPerFullPallet: perPallet,
        stackable: part.fillRule.stackable,
        occupancyPercent: Math.round(occ * 1000) / 10,
      };
    });

    const zoneMap = new Map<
      string,
      { palletCount: number; piecesTotal: number; occFraction: number }
    >();
    for (const item of pallets) {
      const curr = zoneMap.get(item.pallet.destinationId) ?? {
        palletCount: 0,
        piecesTotal: 0,
        occFraction: 0,
      };
      curr.palletCount += 1;
      curr.piecesTotal += item.pallet.pieces;
      curr.occFraction += item.pallet.occupancy;
      zoneMap.set(item.pallet.destinationId, curr);
    }

    const destinationZones = Array.from(zoneMap.entries())
      .map(([destinationId, stats]) => {
        const dest = destinationsById.get(destinationId);
        return {
          destinationId,
          destinationName: dest?.name ?? destinationId,
          unloadOrder: dest?.unloadOrder,
          palletCount: stats.palletCount,
          piecesTotal: stats.piecesTotal,
          occupancyPercent: Math.round(stats.occFraction * 1000) / 10,
        };
      })
      .sort((a, b) => (b.unloadOrder ?? 0) - (a.unloadOrder ?? 0));

    return {
      trailer,
      trailerType,
      validation,
      occupancyPercent,
      equivalentPositions,
      referencePositionsTotal: effectiveReference,
      pallets,
      destinationZones,
    };
  }

  remainingForPart(params: {
    trailer: Trailer;
    trailerType: TrailerType;
    part: PartNumber;
    partsByCode: Map<string, PartNumber>;
  }): RemainingForPartDTO {
    const { trailer, trailerType, part, partsByCode } = params;
    const currentOcc = OccupancyCalculator.calculateTrailerOccupancy(
      trailer,
      partsByCode,
      trailerType,
    );
    const info = OccupancyCalculator.remainingCapacityForPart(currentOcc, part, trailerType);
    return {
      additionalPallets: info.additionalPallets,
      additionalPieces: info.additionalPieces,
      remainingPercent: Math.round(info.remainingFraction * 1000) / 10,
    };
  }
}

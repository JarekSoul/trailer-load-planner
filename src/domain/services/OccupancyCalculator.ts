import type { PartNumber, Trailer, TrailerType } from '../entities';
import { Occupancy, OCCUPANCY_EPSILON } from '../value-objects';
import { PalletCalculator } from './PalletCalculator';

export interface RemainingCapacityInfo {
  remainingFraction: number;
  additionalPallets: number;
  additionalPieces: number;
}

export const OccupancyCalculator = {
  calculatePartOccupancy(pieces: number, part: PartNumber, trailerType: TrailerType): number {
    const needed = PalletCalculator.palletsNeeded(pieces, part.fillRule);
    if (needed === 0) {
      return 0;
    }
    return needed * PalletCalculator.palletOccupancy(part.fillRule, trailerType);
  },

  calculateTrailerOccupancy(
    trailer: Trailer,
    partsByCode?: Map<string, PartNumber>,
    trailerType?: TrailerType,
  ): number {
    let total = 0;
    for (const pallet of trailer.pallets) {
      if (partsByCode && trailerType) {
        const part = partsByCode.get(pallet.partCode);
        if (part) {
          total += PalletCalculator.palletOccupancy(part.fillRule, trailerType);
          continue;
        }
      }
      total += pallet.occupancy;
    }
    return total;
  },

  getTrailerOccupancyObject(
    trailer: Trailer,
    partsByCode?: Map<string, PartNumber>,
    trailerType?: TrailerType,
  ): Occupancy {
    return Occupancy.fromFraction(
      this.calculateTrailerOccupancy(trailer, partsByCode, trailerType),
    );
  },

  calculateEquivalentPositions(
    occupancyFraction: number,
    referencePalletsPerFullTrailer: number,
  ): number {
    return Math.round(occupancyFraction * referencePalletsPerFullTrailer * 10) / 10;
  },

  remainingCapacityForPart(
    currentOccupancyFraction: number,
    part: PartNumber,
    trailerType: TrailerType,
  ): RemainingCapacityInfo {
    const remainingFraction = Math.max(0, 1 - currentOccupancyFraction);
    const singleOcc = PalletCalculator.palletOccupancy(part.fillRule, trailerType);
    const additionalPallets =
      singleOcc > 0 ? Math.max(0, Math.floor((remainingFraction + OCCUPANCY_EPSILON) / singleOcc)) : 0;
    const perPallet = PalletCalculator.piecesPerPallet(part.fillRule);

    return {
      remainingFraction,
      additionalPallets,
      additionalPieces: Math.floor(additionalPallets * perPallet),
    };
  },
};

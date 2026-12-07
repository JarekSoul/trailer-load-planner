import type { FillRule, Pallet, PartNumber, TrailerType } from '../entities';
import { InvalidFillRuleError } from '../errors';
import { Dimensions, Quantity } from '../value-objects';

const CALC_EPSILON = 1e-9;

function assertValidFillRule(fillRule: FillRule): void {
  if (!Number.isFinite(fillRule.palletsPerFullTrailer) || fillRule.palletsPerFullTrailer <= 0) {
    throw new InvalidFillRuleError(
      'La regla de llenado debe indicar un número de tarimas por trailer mayor a 0.',
    );
  }
  if (!Number.isFinite(fillRule.piecesPerFullTrailer) || fillRule.piecesPerFullTrailer <= 0) {
    throw new InvalidFillRuleError(
      'La regla de llenado debe indicar una cantidad de piezas por trailer mayor a 0.',
    );
  }
  if (fillRule.overrideDims) {
    Dimensions.create(fillRule.overrideDims.lengthIn, fillRule.overrideDims.widthIn);
  }
}

export const PalletCalculator = {
  piecesPerPallet(fillRule: FillRule): number {
    assertValidFillRule(fillRule);
    return fillRule.piecesPerFullTrailer / fillRule.palletsPerFullTrailer;
  },

  palletsNeeded(pieces: number, fillRule: FillRule): number {
    const qty = Quantity.create(pieces);
    const perPallet = this.piecesPerPallet(fillRule);
    if (qty.value === 0) {
      return 0;
    }
    return Math.ceil(qty.value / perPallet - CALC_EPSILON);
  },

  palletVisualDimensionsIn(
    fillRule: FillRule,
    trailerType: TrailerType,
  ): { lengthIn: number; widthIn: number } {
    assertValidFillRule(fillRule);
    if (fillRule.overrideDims) {
      return {
        lengthIn: fillRule.overrideDims.lengthIn,
        widthIn: fillRule.overrideDims.widthIn,
      };
    }

    const palletsWide = Math.max(1, trailerType.palletsWide);
    const rowsPerTrailer = fillRule.palletsPerFullTrailer / palletsWide;
    const lengthIn = trailerType.lengthIn / rowsPerTrailer;
    const widthIn = trailerType.widthIn / palletsWide;

    return { lengthIn, widthIn };
  },

  palletOccupancy(fillRule: FillRule, trailerType: TrailerType): number {
    assertValidFillRule(fillRule);
    let baseFloorOccupancy: number;

    if (fillRule.overrideDims) {
      const palletsWide = Math.max(1, trailerType.palletsWide);
      const laneWidth = trailerType.widthIn / palletsWide;
      const lanesUsed = Math.max(
        1,
        Math.min(palletsWide, Math.ceil(fillRule.overrideDims.widthIn / laneWidth - CALC_EPSILON)),
      );
      baseFloorOccupancy =
        (fillRule.overrideDims.lengthIn / trailerType.lengthIn) * (lanesUsed / palletsWide);
    } else {
      baseFloorOccupancy = 1 / fillRule.palletsPerFullTrailer;
    }

    return fillRule.stackable ? baseFloorOccupancy / 2 : baseFloorOccupancy;
  },

  isIncompletePallet(pallet: Pallet, fillRule: FillRule): boolean {
    const perPallet = this.piecesPerPallet(fillRule);
    return pallet.pieces < perPallet - 1e-6;
  },

  createPalletsForPart(params: {
    part: PartNumber;
    pieces: number;
    destinationId: string;
    trailerType: TrailerType;
    idGenerator?: (index: number) => string;
  }): Pallet[] {
    const { part, pieces, destinationId, trailerType, idGenerator } = params;
    const totalPallets = this.palletsNeeded(pieces, part.fillRule);
    if (totalPallets === 0) {
      return [];
    }

    const perPallet = this.piecesPerPallet(part.fillRule);
    const singleOccupancy = this.palletOccupancy(part.fillRule, trailerType);
    const pallets: Pallet[] = [];

    for (let i = 0; i < totalPallets; i++) {
      const isLast = i === totalPallets - 1;
      const rawPieces = isLast ? pieces - perPallet * (totalPallets - 1) : perPallet;
      const cleanPieces = Math.max(0, Math.round(rawPieces * 1000) / 1000);

      pallets.push({
        id: idGenerator ? idGenerator(i) : `${part.code}-${destinationId}-${i + 1}`,
        partCode: part.code,
        destinationId,
        pieces: cleanPieces,
        occupancy: singleOccupancy,
        slotIndex: null,
        locked: false,
      });
    }

    return pallets;
  },
};

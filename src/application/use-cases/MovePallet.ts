import type { LoadPlan, Pallet, PartNumber, Trailer, TrailerType } from '@domain/entities';
import { LoadValidator, type PlanValidationResult } from '@domain/index';

export interface MovePalletInput {
  plan: LoadPlan;
  palletId: string;
  targetTrailerId: string | 'UNASSIGNED';
  targetIndex?: number;
  lockOnMove?: boolean;
  trailerTypesById: Map<string, TrailerType>;
  partsByCode: Map<string, PartNumber>;
}

export interface MovePartBlockInput {
  plan: LoadPlan;
  sourceTrailerId: string | 'UNASSIGNED';
  partCode: string;
  destinationId: string;
  targetTrailerId: string | 'UNASSIGNED';
  lockOnMove?: boolean;
  trailerTypesById: Map<string, TrailerType>;
  partsByCode: Map<string, PartNumber>;
}

export interface MoveResult {
  plan: LoadPlan;
  validation: PlanValidationResult;
}

function refreshTrailerMetadata(trailer: Trailer): Trailer {
  const reindexed = trailer.pallets.map((p, idx) => ({ ...p, slotIndex: idx }));
  const destinationIds = Array.from(new Set(reindexed.map((p) => p.destinationId)));
  return {
    ...trailer,
    destinationIds,
    pallets: reindexed,
  };
}

export class MovePalletUseCase {
  execute(input: MovePalletInput): MoveResult {
    const {
      plan,
      palletId,
      targetTrailerId,
      targetIndex,
      lockOnMove = true,
      trailerTypesById,
      partsByCode,
    } = input;

    let movingPallet: Pallet | null = null;

    const strippedTrailers = plan.trailers.map((t) => {
      const found = t.pallets.find((p) => p.id === palletId);
      if (!found) return t;
      movingPallet = found;
      return refreshTrailerMetadata({
        ...t,
        pallets: t.pallets.filter((p) => p.id !== palletId),
      });
    });

    let strippedUnassigned = plan.unassigned;
    if (!movingPallet) {
      const foundUnassigned = plan.unassigned.find((p) => p.id === palletId);
      if (foundUnassigned) {
        movingPallet = foundUnassigned;
        strippedUnassigned = plan.unassigned.filter((p) => p.id !== palletId);
      }
    }

    if (!movingPallet) {
      return {
        plan,
        validation: LoadValidator.validateLoadPlan(plan, trailerTypesById, partsByCode),
      };
    }

    const updatedPallet: Pallet = {
      ...(movingPallet as Pallet),
      locked: targetTrailerId === 'UNASSIGNED' ? false : lockOnMove,
    };

    let nextTrailers = strippedTrailers;
    let nextUnassigned = strippedUnassigned;

    if (targetTrailerId === 'UNASSIGNED') {
      nextUnassigned = [...strippedUnassigned, { ...updatedPallet, slotIndex: null }];
    } else {
      nextTrailers = strippedTrailers.map((t) => {
        if (t.id !== targetTrailerId) return t;
        const pallets = [...t.pallets];
        const insertAt =
          targetIndex !== undefined && targetIndex >= 0 && targetIndex <= pallets.length
            ? targetIndex
            : pallets.length;
        pallets.splice(insertAt, 0, updatedPallet);
        return refreshTrailerMetadata({ ...t, pallets });
      });
    }

    const nextPlan: LoadPlan = {
      ...plan,
      trailers: nextTrailers,
      unassigned: nextUnassigned,
    };

    return {
      plan: nextPlan,
      validation: LoadValidator.validateLoadPlan(nextPlan, trailerTypesById, partsByCode),
    };
  }

  movePartBlock(input: MovePartBlockInput): MoveResult {
    const {
      plan,
      sourceTrailerId,
      partCode,
      destinationId,
      targetTrailerId,
      lockOnMove = true,
      trailerTypesById,
      partsByCode,
    } = input;

    if (sourceTrailerId === targetTrailerId) {
      return {
        plan,
        validation: LoadValidator.validateLoadPlan(plan, trailerTypesById, partsByCode),
      };
    }

    const matchesBlock = (p: Pallet) =>
      p.partCode === partCode && p.destinationId === destinationId;

    let movingPallets: Pallet[] = [];

    let nextTrailers = plan.trailers.map((t) => {
      if (t.id !== sourceTrailerId) return t;
      movingPallets = t.pallets.filter(matchesBlock);
      return refreshTrailerMetadata({
        ...t,
        pallets: t.pallets.filter((p) => !matchesBlock(p)),
      });
    });

    let nextUnassigned = plan.unassigned;
    if (sourceTrailerId === 'UNASSIGNED') {
      movingPallets = plan.unassigned.filter(matchesBlock);
      nextUnassigned = plan.unassigned.filter((p) => !matchesBlock(p));
    }

    if (movingPallets.length === 0) {
      return {
        plan,
        validation: LoadValidator.validateLoadPlan(plan, trailerTypesById, partsByCode),
      };
    }

    const updatedBlock = movingPallets.map((p) => ({
      ...p,
      locked: targetTrailerId === 'UNASSIGNED' ? false : lockOnMove,
    }));

    if (targetTrailerId === 'UNASSIGNED') {
      nextUnassigned = [
        ...nextUnassigned,
        ...updatedBlock.map((p) => ({ ...p, slotIndex: null })),
      ];
    } else {
      nextTrailers = nextTrailers.map((t) => {
        if (t.id !== targetTrailerId) return t;
        return refreshTrailerMetadata({
          ...t,
          pallets: [...t.pallets, ...updatedBlock],
        });
      });
    }

    const nextPlan: LoadPlan = {
      ...plan,
      trailers: nextTrailers,
      unassigned: nextUnassigned,
    };

    return {
      plan: nextPlan,
      validation: LoadValidator.validateLoadPlan(nextPlan, trailerTypesById, partsByCode),
    };
  }
}

import type { Destination, LoadPlan, Pallet, PartNumber, TrailerType } from '@domain/entities';
import { LoadValidator } from '@domain/index';
import type { AutoPlanSummaryDTO } from '../dto';
import { FirstFitDecreasingPlanner } from './FirstFitDecreasingPlanner';
import type { PlannerStrategy } from './PlannerStrategy';

export interface ReplanKeepingLocksInput {
  plan: LoadPlan;
  trailerType: TrailerType;
  partsByCode: Map<string, PartNumber>;
  destinationsById: Map<string, Destination>;
}

export class ReplanKeepingLocksUseCase {
  constructor(private readonly strategy: PlannerStrategy = new FirstFitDecreasingPlanner()) {}

  execute(input: ReplanKeepingLocksInput): AutoPlanSummaryDTO {
    const { plan, trailerType, partsByCode, destinationsById } = input;

    const lockedPalletsByTrailer = new Map<string, Pallet[]>();
    const unlockedPallets: Pallet[] = [];

    for (const trailer of plan.trailers) {
      const locked = trailer.pallets.filter((p) => p.locked).map((p) => ({ ...p }));
      const unlocked = trailer.pallets
        .filter((p) => !p.locked)
        .map((p) => ({ ...p, slotIndex: null, locked: false }));
      lockedPalletsByTrailer.set(trailer.id, locked);
      unlockedPallets.push(...unlocked);
    }

    for (const pallet of plan.unassigned) {
      unlockedPallets.push({ ...pallet, slotIndex: null, locked: false });
    }

    const output = this.strategy.plan({
      planId: plan.id,
      date: plan.date,
      orders: [],
      unlockedPallets,
      lockedPalletsByTrailer,
      trailerIds: plan.trailers.map((t) => t.id),
      truckCount: plan.trailers.length,
      trailerType,
      partsByCode,
      destinationsById,
    });

    const trailerTypesById = new Map<string, TrailerType>([[trailerType.id, trailerType]]);
    const validation = LoadValidator.validateLoadPlan(output.plan, trailerTypesById, partsByCode);

    return {
      plan: output.plan,
      validation,
      extraTrucksNeeded: output.extraTrucksNeeded,
    };
  }
}

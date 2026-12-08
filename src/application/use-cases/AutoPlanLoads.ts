import type { Destination, LoadPlan, PartNumber, TrailerType } from '@domain/entities';
import { LoadValidator } from '@domain/index';
import type { AutoPlanSummaryDTO } from '../dto';
import type { OrderRecord, PlanRepository } from '../ports';
import { FirstFitDecreasingPlanner } from './FirstFitDecreasingPlanner';
import type { PlannerStrategy } from './PlannerStrategy';

export interface AutoPlanLoadsInput {
  date: string;
  orders: OrderRecord[];
  truckCount: number;
  trailerType: TrailerType;
  partsByCode: Map<string, PartNumber>;
  destinationsById: Map<string, Destination>;
  save?: boolean;
}

export class AutoPlanLoadsUseCase {
  constructor(
    private readonly strategy: PlannerStrategy = new FirstFitDecreasingPlanner(),
    private readonly planRepo?: PlanRepository,
  ) {}

  async execute(input: AutoPlanLoadsInput): Promise<AutoPlanSummaryDTO> {
    const { date, orders, truckCount, trailerType, partsByCode, destinationsById, save = false } =
      input;

    const output = this.strategy.plan({
      planId: `plan-${date}`,
      date,
      orders,
      truckCount,
      trailerType,
      partsByCode,
      destinationsById,
    });

    const trailerTypesById = new Map<string, TrailerType>([[trailerType.id, trailerType]]);
    const validation = LoadValidator.validateLoadPlan(output.plan, trailerTypesById, partsByCode);

    if (save && this.planRepo) {
      await this.planRepo.save(output.plan);
    }

    return {
      plan: output.plan,
      validation,
      extraTrucksNeeded: output.extraTrucksNeeded,
    };
  }
}

export class ConfirmPlanUseCase {
  constructor(private readonly planRepo: PlanRepository) {}

  async execute(params: {
    plan: LoadPlan;
    trailerTypesById: Map<string, TrailerType>;
    partsByCode: Map<string, PartNumber>;
  }): Promise<void> {
    LoadValidator.assertLoadPlanValid(
      params.plan,
      params.trailerTypesById,
      params.partsByCode,
    );
    await this.planRepo.save(params.plan);
  }
}

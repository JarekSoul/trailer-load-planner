import type {
  Destination,
  LoadPlan,
  Pallet,
  PartNumber,
  TrailerType,
} from '@domain/entities';
import type { OrderRecord } from '../ports';

export interface PlannerInput {
  planId: string;
  date: string;
  orders: OrderRecord[];
  unlockedPallets?: Pallet[];
  lockedPalletsByTrailer?: Map<string, Pallet[]>;
  trailerIds?: string[];
  truckCount: number;
  trailerType: TrailerType;
  partsByCode: Map<string, PartNumber>;
  destinationsById: Map<string, Destination>;
}

export interface PlannerOutput {
  plan: LoadPlan;
  extraTrucksNeeded: number;
}

export interface PlannerStrategy {
  readonly name: string;
  plan(input: PlannerInput): PlannerOutput;
}

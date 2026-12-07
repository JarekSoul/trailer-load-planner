import type { Destination, LoadPlan, PartNumber, TrailerType } from '@domain/entities';

export interface CatalogRepository {
  getAll(): Promise<PartNumber[]>;
  save(p: PartNumber): Promise<void>;
  saveAll?(parts: PartNumber[]): Promise<void>;
  delete?(code: string): Promise<void>;
}

export interface OrderRecord {
  partCode: string;
  pieces: number;
  destinationId: string;
}

export interface OrdersSource {
  getOrders(date: string): Promise<OrderRecord[]>;
}

export interface PlanRepository {
  load(date: string): Promise<LoadPlan | null>;
  save(plan: LoadPlan): Promise<void>;
}

export interface PlanExporter {
  export(plan: LoadPlan): Promise<Blob>;
}

export interface DestinationRepository {
  getAll(): Promise<Destination[]>;
  save(destination: Destination): Promise<void>;
  saveAll?(destinations: Destination[]): Promise<void>;
  delete?(id: string): Promise<void>;
}

export interface TrailerTypeRepository {
  getAll(): Promise<TrailerType[]>;
  save(trailerType: TrailerType): Promise<void>;
  saveAll?(trailerTypes: TrailerType[]): Promise<void>;
}

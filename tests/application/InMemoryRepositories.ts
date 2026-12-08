import type { Destination, LoadPlan, PartNumber, TrailerType } from '@domain/entities';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import type {
  CatalogRepository,
  DestinationRepository,
  PlanExporter,
  PlanRepository,
  TrailerTypeRepository,
} from '@application/ports';

export class InMemoryCatalogRepository implements CatalogRepository {
  private items = new Map<string, PartNumber>();

  constructor(initial: PartNumber[] = []) {
    for (const p of initial) {
      this.items.set(p.code, p);
    }
  }

  async getAll(): Promise<PartNumber[]> {
    return Array.from(this.items.values());
  }

  async save(p: PartNumber): Promise<void> {
    this.items.set(p.code, p);
  }

  async saveAll(parts: PartNumber[]): Promise<void> {
    for (const p of parts) {
      this.items.set(p.code, p);
    }
  }
}

export class InMemoryDestinationRepository implements DestinationRepository {
  private items = new Map<string, Destination>();

  constructor(initial: Destination[] = []) {
    for (const d of initial) {
      this.items.set(d.id, d);
    }
  }

  async getAll(): Promise<Destination[]> {
    return Array.from(this.items.values());
  }

  async save(d: Destination): Promise<void> {
    this.items.set(d.id, d);
  }

  async saveAll(list: Destination[]): Promise<void> {
    for (const d of list) {
      this.items.set(d.id, d);
    }
  }
}

export class InMemoryTrailerTypeRepository implements TrailerTypeRepository {
  private items = new Map<string, TrailerType>();

  constructor(initial: TrailerType[] = DEFAULT_TRAILER_TYPES) {
    for (const t of initial) {
      this.items.set(t.id, t);
    }
  }

  async getAll(): Promise<TrailerType[]> {
    return Array.from(this.items.values());
  }

  async save(t: TrailerType): Promise<void> {
    this.items.set(t.id, t);
  }

  async saveAll(list: TrailerType[]): Promise<void> {
    for (const t of list) {
      this.items.set(t.id, t);
    }
  }
}

export class InMemoryPlanRepository implements PlanRepository {
  private plans = new Map<string, LoadPlan>();

  async load(date: string): Promise<LoadPlan | null> {
    return this.plans.get(date) ?? null;
  }

  async save(plan: LoadPlan): Promise<void> {
    this.plans.set(plan.date, plan);
  }
}

export class FakePlanExporter implements PlanExporter {
  public lastExported: LoadPlan | null = null;

  async export(plan: LoadPlan): Promise<Blob> {
    this.lastExported = plan;
    return new Blob([JSON.stringify(plan)], { type: 'application/json' });
  }
}

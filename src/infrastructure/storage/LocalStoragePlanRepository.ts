import type { LoadPlan } from '@domain/entities';
import type { PlanRepository } from '@application/ports';

const STORAGE_PREFIX = 'tlp_load_plan_v1_';

export class LocalStoragePlanRepository implements PlanRepository {
  async load(date: string): Promise<LoadPlan | null> {
    try {
      const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${date}`);
      if (!raw) return null;
      return JSON.parse(raw) as LoadPlan;
    } catch {
      return null;
    }
  }

  async save(plan: LoadPlan): Promise<void> {
    window.localStorage.setItem(`${STORAGE_PREFIX}${plan.date}`, JSON.stringify(plan));
  }
}

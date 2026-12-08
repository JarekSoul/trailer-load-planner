/**
 * WeeklyPlanRepository — guarda un plan semanal por semana en localStorage.
 *
 * Key: tlp.weeklyPlan.<weekKey>. Un JSON corrupto o con versión distinta a 1
 * se trata como "no hay plan guardado".
 */

import { safeSetItem, WEEKLY_PLAN_PREFIX } from '../storage/WorkStatePersistence';
import type { WeeklyPlan } from './WeeklyPlanModel';

const keyFor = (weekKey: string): string => `${WEEKLY_PLAN_PREFIX}${weekKey}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadWeeklyPlan(weekKey: string): WeeklyPlan | null {
  const raw = storage()?.getItem(keyFor(weekKey));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WeeklyPlan> | null;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
    if (!Array.isArray(parsed.days) || !Array.isArray(parsed.trucks) || !Array.isArray(parsed.moves)) return null;
    return parsed as WeeklyPlan;
  } catch {
    return null;
  }
}

/** Guarda la semana; si falla (cuota llena) queda el aviso visible de WorkStatePersistence. */
export function saveWeeklyPlan(plan: WeeklyPlan): boolean {
  return safeSetItem(keyFor(plan.weekKey), JSON.stringify(plan));
}

/**
 * syncHooks — puntos de enganche entre el tablero de Plan del día (usePlanStore) y el planeador
 * semanal (useWeeklyPlanStore). Los stores no se importan entre sí para sincronizar: llaman a
 * estos ganchos y `boardWeeklySync` los llena.
 *
 * - Solo las acciones manuales de Jarek llaman a los ganchos (nunca init, rehidratación ni EDI).
 * - `whileSyncing` marca que se está aplicando el reflejo de una acción: mientras tanto nadie
 *   vuelve a disparar sincronía (sin bucles).
 * - Cada acción sincronizada lleva una etiqueta (`syncTag`) en la entrada de deshacer de ambos
 *   stores: deshacer/rehacer en cualquiera de las dos pantallas mueve las dos.
 */
import type { LoadPlan } from '@domain/entities';
import type { WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import type { Ymd } from '@domain/weekly/WeekCalendar';

export type BoardSyncOutcome =
  | { ok: true; board: LoadPlan; tag?: string; notice?: string }
  | { ok: false; reason: string };

export type SyncSide = 'board' | 'weekly';

export interface SyncHooks {
  /** El tablero ligado al día `day` cambió por una acción manual: reflejarlo en el planeador. */
  boardChanged?: (day: Ymd, prev: LoadPlan | null, next: LoadPlan) => BoardSyncOutcome;
  /** El planeador cambió por una acción manual: reflejarlo en el tablero. Regresa la etiqueta si cambió. */
  weeklyChanged?: (prev: WeeklyPlan, next: WeeklyPlan) => string | null;
  /** Deshacer/rehacer del otro lado con la misma etiqueta. true si se aplicó. */
  partner?: (from: SyncSide, op: 'undo' | 'redo', tag: string) => boolean;
  /** Tablero del día armado desde el planeador (preserve: conservar el acomodo de lo que no cambió). */
  rebuildBoard?: (day: Ymd, board: LoadPlan | null, preserve: boolean) => LoadPlan | null;
  /** Plan semanal que contiene el día (para saber la ruta de cada camión), o null. */
  weeklyPlanFor?: (day: Ymd) => WeeklyPlan | null;
}

export const syncHooks: SyncHooks = {};

let depth = 0;

export const isSyncing = (): boolean => depth > 0;

export function whileSyncing<T>(fn: () => T): T {
  depth += 1;
  try {
    return fn();
  } finally {
    depth -= 1;
  }
}

/** Entrada de deshacer con su etiqueta de sincronía. */
export type Tagged<T> = T & { syncTag?: string };

export function withTag<T extends object>(value: T, tag: string | null | undefined): Tagged<T> {
  return tag ? { ...value, syncTag: tag } : value;
}

export function stripTag<T extends object>(value: Tagged<T>): T {
  if (!('syncTag' in value)) return value;
  const { syncTag: _tag, ...rest } = value;
  void _tag;
  return rest as T;
}

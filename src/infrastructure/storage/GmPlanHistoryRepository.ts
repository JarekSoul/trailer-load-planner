/**
 * GmPlanHistoryRepository
 * Guarda el historial de Planes del Día GM descargados, uno por fecha de entrega.
 *
 * Reglas:
 *  - Plan descargado = plan guardado. Si se vuelve a descargar el plan de una fecha,
 *    se sobrescribe el guardado de esa fecha (filas nuevas), pero los consecutivos
 *    de INICIO de esa fecha se conservan (no cambian aunque descargues varias veces).
 *  - Los consecutivos de inicio de una fecha nueva salen del último plan guardado
 *    anterior a esa fecha: inicio = inicio_anterior + usados_anterior.
 *    Ej. ayer GMS usó 23 → hoy inicia en 24 → mañana en 25.
 *  - Solo cambian si el usuario los edita a mano en la aplicación.
 *
 * Key: tlp_gm_plan_history_v1 → Record<"YYYY-MM-DD", SavedGmPlan>
 */

import type { GmDailyPlanRow, GmInvoiceCounters } from '../edi/GmDailyPlanExporter';
import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';
import appConfig from '../config/appConfig.json';
import { datesToKeep, monthOfDate } from '@domain/shipping/GmHistoryRetention';

export const GM_PREFIXES = ['GMS', 'GMP', 'GMM', 'GMU'] as const;

export const DEFAULT_GM_COUNTERS: GmInvoiceCounters = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };

export interface SavedGmPlan {
  /** Fecha de entrega "YYYY-MM-DD" */
  date: string;
  /** Primer consecutivo que usa este plan, por prefijo */
  startCounters: GmInvoiceCounters;
  /** Cuántos consecutivos consumió el plan, por prefijo (0 si aún no se descarga) */
  usedCounters: GmInvoiceCounters;
  /** Filas exactamente como se descargaron (vacío si solo se fijaron consecutivos) */
  rows: GmDailyPlanRow[];
  /** true si el usuario editó a mano los consecutivos de inicio */
  manual: boolean;
  /** ISO timestamp de la última descarga, null si aún no se descarga */
  downloadedAt: string | null;
  downloads: number;
  /** Se editaron consecutivos después de descargar: hay que regenerar el archivo */
  pendingRegenerate: boolean;
}

const STORAGE_KEY = 'tlp_gm_plan_history_v1';
/** Meses ya respaldados en Excel (ver MonthlyPlansArchive). */
const ARCHIVE_KEY = 'tlp_gm_plan_archive_v1';
/** Cuántos meses recientes se conservan siempre y tope de seguridad: se cambian en config/appConfig.json */
const KEEP_MONTHS = Math.max(1, Math.floor(Number(appConfig.gmPlanHistoryKeepMonths)) || 2);
const HARD_LIMIT = Math.max(31, Math.floor(Number(appConfig.gmPlanHistoryHardLimit)) || 120);

const ZERO: GmInvoiceCounters = { GMS: 0, GMP: 0, GMM: 0, GMU: 0 };

function sanitizeCounters(raw: unknown, fallback: GmInvoiceCounters): GmInvoiceCounters {
  const obj = (raw ?? {}) as Partial<Record<string, unknown>>;
  const out = { ...fallback };
  for (const p of GM_PREFIXES) {
    const n = Number(obj[p]);
    if (Number.isFinite(n)) out[p] = Math.max(0, Math.floor(n));
  }
  return out;
}

export function loadGmPlanHistory(): Record<string, SavedGmPlan> {
  const raw = safeGetItem(STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, Partial<SavedGmPlan>>;
    const out: Record<string, SavedGmPlan> = {};
    for (const [date, p] of Object.entries(parsed)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !p) continue;
      out[date] = {
        date,
        startCounters: sanitizeCounters(p.startCounters, DEFAULT_GM_COUNTERS),
        usedCounters: sanitizeCounters(p.usedCounters, ZERO),
        rows: Array.isArray(p.rows) ? p.rows : [],
        manual: Boolean(p.manual),
        downloadedAt: p.downloadedAt ?? null,
        downloads: Number(p.downloads) || 0,
        pendingRegenerate: Boolean(p.pendingRegenerate),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function loadArchivedMonths(): string[] {
  try {
    const parsed = JSON.parse(safeGetItem(ARCHIVE_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === 'string') : [];
  } catch {
    return [];
  }
}

export function markMonthsArchived(months: string[]): void {
  const all = new Set([...loadArchivedMonths(), ...months]);
  setItemOrThrow(ARCHIVE_KEY, JSON.stringify([...all].sort()));
}

const monthKeyOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** Meses anteriores al actual con planes guardados y sin Excel respaldado todavía. */
export function pendingArchiveMonths(now: Date = new Date()): string[] {
  const current = monthKeyOf(now);
  const done = new Set(loadArchivedMonths());
  const months = new Set(Object.keys(loadGmPlanHistory()).map(monthOfDate));
  return [...months].filter((m) => m < current && !done.has(m)).sort();
}

/** Planes guardados de un mes "YYYY-MM", en orden de fecha. */
export function plansOfMonth(month: string): SavedGmPlan[] {
  const history = loadGmPlanHistory();
  return Object.keys(history)
    .filter((d) => monthOfDate(d) === month)
    .sort()
    .map((d) => history[d]!);
}

/** Un mes vuelve a "pendiente de respaldar" si se escribe un plan suyo después de archivarse. */
function unarchiveMonthOf(date: string): void {
  const month = monthOfDate(date);
  const all = loadArchivedMonths();
  if (all.includes(month)) setItemOrThrow(ARCHIVE_KEY, JSON.stringify(all.filter((m) => m !== month)));
}

function persist(history: Record<string, SavedGmPlan>, touchedDate?: string, now: Date = new Date()): void {
  if (touchedDate) unarchiveMonthOf(touchedDate);
  const keep = datesToKeep(Object.keys(history), {
    currentMonth: monthKeyOf(now),
    keepMonths: KEEP_MONTHS,
    hardLimit: HARD_LIMIT,
    archivedMonths: new Set(loadArchivedMonths()),
  });
  const trimmed: Record<string, SavedGmPlan> = {};
  for (const d of keep) trimmed[d] = history[d]!;
  setItemOrThrow(STORAGE_KEY, JSON.stringify(trimmed));
}

export function getSavedGmPlan(date: string): SavedGmPlan | null {
  return loadGmPlanHistory()[date] ?? null;
}

/** Siguiente consecutivo disponible después de un plan guardado. */
export function getEndCounters(plan: SavedGmPlan): GmInvoiceCounters {
  const out = { ...plan.startCounters };
  for (const p of GM_PREFIXES) out[p] = plan.startCounters[p] + plan.usedCounters[p];
  return out;
}

/** Último plan guardado con fecha estrictamente anterior a `date`. */
export function getPreviousSavedGmPlan(date: string): SavedGmPlan | null {
  const history = loadGmPlanHistory();
  const prev = Object.keys(history)
    .filter((d) => d < date)
    .sort()
    .pop();
  return prev ? history[prev]! : null;
}

export type CounterSource = 'saved' | 'manual' | 'previous-day' | 'default';

/**
 * Consecutivos con los que debe iniciar el plan de `date`.
 *  1. Si ya hay plan guardado (o consecutivos fijados a mano) para esa fecha → esos, congelados.
 *  2. Si no, los que siguen al último plan guardado anterior.
 *  3. Si no hay historial → 1.
 */
export function resolveStartCounters(date: string): {
  counters: GmInvoiceCounters;
  source: CounterSource;
} {
  const saved = getSavedGmPlan(date);
  if (saved) {
    return { counters: { ...saved.startCounters }, source: saved.manual ? 'manual' : 'saved' };
  }
  const prev = getPreviousSavedGmPlan(date);
  if (prev) return { counters: getEndCounters(prev), source: 'previous-day' };
  return { counters: { ...DEFAULT_GM_COUNTERS }, source: 'default' };
}

/**
 * Guarda el plan descargado para `date`. Sobrescribe filas y consumo,
 * pero conserva los consecutivos de inicio si la fecha ya existía.
 */
export function saveDownloadedGmPlan(
  date: string,
  startCounters: GmInvoiceCounters,
  nextCounters: GmInvoiceCounters,
  rows: GmDailyPlanRow[],
  now: Date = new Date(),
): SavedGmPlan {
  const history = loadGmPlanHistory();
  const existing = history[date];
  const start = existing ? existing.startCounters : { ...startCounters };
  const used = { ...ZERO };
  for (const p of GM_PREFIXES) used[p] = Math.max(0, nextCounters[p] - startCounters[p]);

  const plan: SavedGmPlan = {
    date,
    startCounters: start,
    usedCounters: used,
    rows,
    manual: existing?.manual ?? false,
    downloadedAt: now.toISOString(),
    downloads: (existing?.downloads ?? 0) + 1,
    pendingRegenerate: false,
  };
  history[date] = plan;
  persist(history, date);
  return plan;
}

/** El usuario cambia a mano los consecutivos de inicio de una fecha. */
export function setManualStartCounters(date: string, counters: GmInvoiceCounters): SavedGmPlan {
  const history = loadGmPlanHistory();
  const existing = history[date];
  const plan: SavedGmPlan = existing
    ? {
        ...existing,
        startCounters: sanitizeCounters(counters, existing.startCounters),
        manual: true,
        pendingRegenerate: existing.downloads > 0,
      }
    : {
        date,
        startCounters: sanitizeCounters(counters, DEFAULT_GM_COUNTERS),
        usedCounters: { ...ZERO },
        rows: [],
        manual: true,
        downloadedAt: null,
        downloads: 0,
        pendingRegenerate: false,
      };
  for (const p of GM_PREFIXES) plan.startCounters[p] = Math.max(1, plan.startCounters[p]);
  history[date] = plan;
  persist(history, date);
  return plan;
}

/** Quita los consecutivos fijados a mano de una fecha que aún no se descarga. */
export function clearManualStartCounters(date: string): void {
  const history = loadGmPlanHistory();
  const existing = history[date];
  if (!existing) return;
  if (existing.downloads === 0) {
    delete history[date];
  } else {
    history[date] = { ...existing, manual: false };
  }
  persist(history, date);
}

/**
 * AuditLogRepository — memoria de cambios.
 *
 * Guarda cada acción manual del usuario (cargas, descargas, ediciones del planeador y del
 * tablero, respaldos) en localStorage para tener un historial completo. Misma clave que la
 * bitácora original (`tlp_audit_log_v1`): las entradas viejas se conservan y su origen se
 * infiere de la acción. Hasta 5,000 entradas, rotando las más viejas.
 */

import { safeGetItem, safeRemoveItem, safeSetItem } from './WorkStatePersistence';

export type AuditActionType =
  // Bitácora original
  | 'EDI_UPLOADED'
  | 'GM_CODES_UPLOADED'
  | 'TEMPLATE_UPLOADED'
  | 'PLAN_GENERATED'
  | 'PLAN_EXPORTED'
  | 'PLAN_CONFIRMED'
  | 'SHIPMENT_REMOVED'
  | 'SHIPMENT_ADDED'
  | 'PART_SAVED'
  | 'PART_DELETED'
  | 'DEST_SAVED'
  | 'DEST_DELETED'
  | 'EXCEL_IMPORTED'
  | 'DOCS_GENERATED'
  // Planeador semanal
  | 'TRUCK_COUNT_CHANGED'
  | 'WEEK_DAYS_CHANGED'
  | 'ROUTE_REFILLED'
  | 'TRUCK_FILLED'
  | 'LOAD_MOVED'
  | 'LOAD_REMOVED'
  | 'LOAD_RETURNED'
  | 'LOAD_ADVANCED'
  | 'PASSED_TO_TODAY'
  | 'TRUCK_ADDED'
  | 'TRUCK_REMOVED'
  | 'TRAILER_TYPE_CHANGED'
  | 'PIECE_ADDED'
  | 'UNDO'
  | 'REDO'
  // Tablero de Plan del día
  | 'BOARD_PALLET_MOVED'
  | 'BOARD_BLOCK_MOVED'
  | 'BOARD_PALLET_LOCKED'
  | 'BOARD_AUTOPLAN'
  | 'BOARD_REPLAN'
  | 'BOARD_FROM_WEEKLY'
  | 'BOARD_SETTINGS_CHANGED'
  | 'BOARD_LOADED'
  // Respaldo / historial
  | 'BACKUP_DOWNLOADED'
  | 'BACKUP_AUTO'
  | 'BACKUP_RESTORED'
  | 'SNAPSHOT_RESTORED';

export type ChangeOrigin = 'planeador' | 'plan-diario' | 'edi' | 'documentos' | 'respaldo' | 'catalogo';

export const CHANGE_ORIGIN_LABELS: Record<ChangeOrigin, string> = {
  planeador: 'Planeador',
  'plan-diario': 'Plan del día',
  edi: 'EDI',
  documentos: 'Documentos',
  respaldo: 'Respaldo',
  catalogo: 'Catálogo',
};

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: AuditActionType;
  summary: string;
  details?: string;
  /** Pantalla/área donde ocurrió (las entradas viejas no lo traen: ver originOf). */
  origin?: ChangeOrigin;
  /** Día afectado (YYYYMMDD o YYYY-MM-DD) */
  day?: string;
  /** Semana afectada (weekKey: lunes YYYY-MM-DD) */
  week?: string;
  /** Antes → después, compacto */
  before?: unknown;
  after?: unknown;
  /** Diferencias (p. ej. EDI anterior vs nuevo) */
  diff?: unknown;
  /** Snapshot para "Restaurar a este punto" */
  snapshotId?: string;
  /** El snapshot es del estado de antes o de después de la acción */
  snapshotWhen?: 'antes' | 'después';
  /** Cambios seguidos con la misma llave (p. ej. un mismo campo) se juntan en una entrada */
  mergeKey?: string;
}

export interface ChangeInput {
  origin: ChangeOrigin;
  action: AuditActionType;
  summary: string;
  details?: string;
  day?: string;
  week?: string;
  before?: unknown;
  after?: unknown;
  diff?: unknown;
  snapshotId?: string;
  snapshotWhen?: 'antes' | 'después';
  mergeKey?: string;
}

export const AUDIT_STORAGE_KEY = 'tlp_audit_log_v1';
export const CHANGE_LOG_MAX = 5000;
/** Ventana para juntar cambios con la misma mergeKey */
const MERGE_WINDOW_MS = 15_000;

const ORIGIN_BY_ACTION: Partial<Record<AuditActionType, ChangeOrigin>> = {
  EDI_UPLOADED: 'edi',
  GM_CODES_UPLOADED: 'plan-diario',
  TEMPLATE_UPLOADED: 'plan-diario',
  PLAN_GENERATED: 'plan-diario',
  PLAN_EXPORTED: 'plan-diario',
  PLAN_CONFIRMED: 'plan-diario',
  SHIPMENT_REMOVED: 'plan-diario',
  SHIPMENT_ADDED: 'plan-diario',
  PART_SAVED: 'catalogo',
  PART_DELETED: 'catalogo',
  DEST_SAVED: 'catalogo',
  DEST_DELETED: 'catalogo',
  EXCEL_IMPORTED: 'catalogo',
  DOCS_GENERATED: 'documentos',
  BACKUP_DOWNLOADED: 'respaldo',
  BACKUP_AUTO: 'respaldo',
  BACKUP_RESTORED: 'respaldo',
  SNAPSHOT_RESTORED: 'respaldo',
};

/** Origen de una entrada; las viejas (sin origin) lo toman de su acción. */
export function originOf(entry: Pick<AuditLogEntry, 'origin' | 'action'>): ChangeOrigin {
  if (entry.origin) return entry.origin;
  const byAction = ORIGIN_BY_ACTION[entry.action];
  if (byAction) return byAction;
  return entry.action.startsWith('BOARD_') ? 'plan-diario' : 'planeador';
}

/** Última lectura/escritura: evita volver a parsear miles de entradas en cada acción. */
let cache: { raw: string; entries: AuditLogEntry[] } | null = null;

/** La más nueva primero. No mutar el arreglo regresado. */
export function loadAuditLog(): AuditLogEntry[] {
  const raw = safeGetItem(AUDIT_STORAGE_KEY);
  if (!raw) return [];
  if (cache && cache.raw === raw) return cache.entries;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const entries = parsed.filter(
      (e): e is AuditLogEntry =>
        !!e && typeof e === 'object' && typeof (e as AuditLogEntry).id === 'string' && typeof (e as AuditLogEntry).summary === 'string',
    );
    cache = { raw, entries };
    return entries;
  } catch {
    return [];
  }
}

function saveAuditLog(entries: AuditLogEntry[]): void {
  const kept = entries.slice(0, CHANGE_LOG_MAX);
  const raw = JSON.stringify(kept);
  if (safeSetItem(AUDIT_STORAGE_KEY, raw)) cache = { raw, entries: kept };
}

const newId = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** Agrega una entrada (la más nueva primero). Regresa la lista completa. */
export function appendChangeEntry(input: ChangeInput): AuditLogEntry[] {
  const current = loadAuditLog();
  const now = new Date();
  const head = current[0];
  if (
    input.mergeKey &&
    head?.mergeKey === input.mergeKey &&
    head.action === input.action &&
    now.getTime() - new Date(head.timestamp).getTime() <= MERGE_WINDOW_MS &&
    !input.snapshotId
  ) {
    const merged: AuditLogEntry = {
      ...head,
      ...stripUndefined(input),
      before: head.before,
      timestamp: now.toISOString(),
      summary: mergeSummary(head, input),
    };
    const next = [merged, ...current.slice(1)];
    saveAuditLog(next);
    return next;
  }
  const entry: AuditLogEntry = { id: newId(), timestamp: now.toISOString(), ...stripUndefined(input) };
  const next = [entry, ...current].slice(0, CHANGE_LOG_MAX);
  saveAuditLog(next);
  return next;
}

/** "Camiones: 2 → 3" + "Camiones: 3 → 4" ⇒ "Camiones: 2 → 4" cuando ambos tienen la forma "x → y". */
function mergeSummary(head: AuditLogEntry, input: ChangeInput): string {
  const re = /^(.*?)(\S+) → (\S+)$/;
  const a = re.exec(head.summary);
  const b = re.exec(input.summary);
  if (a && b && a[1] === b[1]) return `${a[1]}${a[2]} → ${b[3]}`;
  return input.summary;
}

function stripUndefined<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/** Compatibilidad con la bitácora original: origen inferido por la acción. */
export function appendAuditLog(action: AuditActionType, summary: string, details?: string): AuditLogEntry[] {
  return appendChangeEntry({ origin: originOf({ action }), action, summary, details });
}

/** Une dos memorias (sin duplicar ids), la más nueva primero, con el tope de 5,000. */
export function mergeAuditLogs(a: AuditLogEntry[], b: AuditLogEntry[]): AuditLogEntry[] {
  const byId = new Map<string, AuditLogEntry>();
  for (const e of [...a, ...b]) if (!byId.has(e.id)) byId.set(e.id, e);
  return Array.from(byId.values())
    .sort((x, y) => y.timestamp.localeCompare(x.timestamp))
    .slice(0, CHANGE_LOG_MAX);
}

export function replaceAuditLog(entries: AuditLogEntry[]): void {
  saveAuditLog(entries);
}

export function clearAuditLog(): void {
  safeRemoveItem(AUDIT_STORAGE_KEY);
}

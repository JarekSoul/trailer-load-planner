/**
 * SnapshotRepository — fotos ligeras del estado de trabajo para "Restaurar a este punto".
 *
 * Una foto guarda solo el estado de trabajo (Plan del día + EDI cargado, vista/estado del
 * planeador y los planes semanales), sin las pilas de deshacer. Máximo 50, rotando las más
 * viejas; si no caben por cuota, se sueltan las más viejas hasta que quepa.
 */

import {
  flushAllWriters,
  PLAN_STATE_KEY,
  readVersioned,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
  storageKeys,
  WEEKLY_PLAN_PREFIX,
  WEEKLY_UI_KEY,
  writeVersioned,
} from './WorkStatePersistence';

export const SNAPSHOTS_KEY = 'tlp.snapshots';
const SNAPSHOTS_VERSION = 1;
export const SNAPSHOT_MAX = 50;
/**
 * Presupuesto de espacio de todas las fotos juntas (caracteres del JSON guardado, ~2 MB en
 * UTF-16): si se pasan, se sueltan las más viejas para no dejar sin lugar al estado de trabajo.
 */
export const SNAPSHOT_BUDGET_CHARS = 1_000_000;

export interface WorkSnapshot {
  id: string;
  timestamp: string;
  reason: string;
  when: 'antes' | 'después';
  /** clave de localStorage → valor crudo */
  state: Record<string, string>;
}

const isWorkKey = (key: string): boolean =>
  key === PLAN_STATE_KEY || key === WEEKLY_UI_KEY || key.startsWith(WEEKLY_PLAN_PREFIX);

/** Quita history/future del sobre { version, data } (las pilas de deshacer no van en la foto). */
function withoutUndoStacks(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { data?: Record<string, unknown> } | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.data !== 'object') return raw;
    return JSON.stringify({ ...parsed, data: { ...parsed.data, history: [], future: [] } });
  } catch {
    return raw;
  }
}

/** Estado de trabajo actual (escribe primero lo pendiente). */
export function captureWorkState(): Record<string, string> {
  flushAllWriters();
  const out: Record<string, string> = {};
  for (const key of storageKeys().filter(isWorkKey).sort()) {
    const raw = safeGetItem(key);
    if (raw === null) continue;
    out[key] = key === PLAN_STATE_KEY || key === WEEKLY_UI_KEY ? withoutUndoStacks(raw) : raw;
  }
  return out;
}

/**
 * Deja el storage con ese estado de trabajo: escribe sus claves y quita las claves de trabajo
 * que no estaban. No rehidrata los stores (eso lo hace quien llama).
 */
export function writeWorkState(state: Record<string, string>): void {
  for (const key of storageKeys().filter(isWorkKey)) {
    if (!(key in state)) safeRemoveItem(key);
  }
  for (const [key, value] of Object.entries(state)) {
    if (isWorkKey(key)) safeSetItem(key, value);
  }
}

export function listSnapshots(): WorkSnapshot[] {
  const data = readVersioned<unknown>(SNAPSHOTS_KEY, SNAPSHOTS_VERSION);
  if (!Array.isArray(data)) return [];
  return data.filter(
    (s): s is WorkSnapshot =>
      !!s && typeof s === 'object' && typeof (s as WorkSnapshot).id === 'string' && typeof (s as WorkSnapshot).state === 'object',
  );
}

export function getSnapshot(id: string): WorkSnapshot | undefined {
  return listSnapshots().find((s) => s.id === id);
}

/** Guarda la lista; si no cabe, suelta las más viejas hasta que quepa (al menos la más nueva). */
export function saveSnapshots(list: WorkSnapshot[]): boolean {
  let next = list.slice(0, SNAPSHOT_MAX);
  // Presupuesto: se cuenta lo que ocupa cada foto y se sueltan las más viejas que no quepan.
  const ENVELOPE = 64;
  let used = ENVELOPE;
  let keep = 0;
  for (const snap of next) {
    const size = JSON.stringify(snap).length + 1;
    if (keep > 0 && used + size > SNAPSHOT_BUDGET_CHARS) break;
    used += size;
    keep += 1;
  }
  next = next.slice(0, Math.max(1, keep));
  while (next.length > 0) {
    if (writeVersioned(SNAPSHOTS_KEY, SNAPSHOTS_VERSION, next)) return true;
    if (next.length === 1) return false;
    next = next.slice(0, Math.max(1, Math.floor(next.length / 2)));
  }
  return writeVersioned(SNAPSHOTS_KEY, SNAPSHOTS_VERSION, next);
}

/** Toma una foto del estado de trabajo actual. Regresa su id (o null si no se pudo guardar). */
export function takeSnapshot(reason: string, when: 'antes' | 'después' = 'antes'): string | null {
  const snap: WorkSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    reason,
    when,
    state: captureWorkState(),
  };
  return saveSnapshots([snap, ...listSnapshots()]) ? snap.id : null;
}

/** Une dos listas de fotos sin duplicar ids, la más nueva primero (tope 50). */
export function mergeSnapshotLists(a: WorkSnapshot[], b: WorkSnapshot[]): WorkSnapshot[] {
  const byId = new Map<string, WorkSnapshot>();
  for (const s of [...a, ...b]) if (!byId.has(s.id)) byId.set(s.id, s);
  return Array.from(byId.values())
    .sort((x, y) => y.timestamp.localeCompare(x.timestamp))
    .slice(0, SNAPSHOT_MAX);
}

/** Para leer la lista dentro de un respaldo (valor crudo de la clave). */
export function parseSnapshotsRaw(raw: string): WorkSnapshot[] {
  try {
    const parsed = JSON.parse(raw) as { version?: number; data?: unknown } | null;
    if (!parsed || parsed.version !== SNAPSHOTS_VERSION || !Array.isArray(parsed.data)) return [];
    return parsed.data as WorkSnapshot[];
  } catch {
    return [];
  }
}

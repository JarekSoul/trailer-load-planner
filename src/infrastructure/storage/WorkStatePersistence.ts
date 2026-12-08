/**
 * WorkStatePersistence — guardado seguro del estado de trabajo en localStorage.
 *
 * - `safeSetItem`: nunca truena; si falla (cuota llena, storage no disponible) guarda el
 *   error y avisa a los suscriptores para mostrar un aviso visible.
 * - `readVersioned` / `writeVersioned`: sobre `{ version, savedAt, data }` por clave; una
 *   versión distinta o un JSON roto se lee como "no hay nada".
 * - `createDebouncedWriter`: escritura con retraso corto; `flushAllWriters` escribe todo lo
 *   pendiente (se llama en beforeunload / visibilitychange / pagehide).
 * - Rehidratadores: cada store registra cómo releer su estado; `rehydrateAll` los corre con
 *   la bandera `isHydrating()` encendida para que ninguna suscripción escriba de regreso.
 */

/** Claves del estado de trabajo (prefijo `tlp.`; la versión va dentro del sobre). */
export const PLAN_STATE_KEY = 'tlp.planState';
export const PLAN_STATE_VERSION = 1;
export const WEEKLY_UI_KEY = 'tlp.weeklyUi';
export const WEEKLY_UI_VERSION = 1;
/** Planes semanales: `tlp.weeklyPlan.<weekKey>` (ver WeeklyPlanRepository). */
export const WEEKLY_PLAN_PREFIX = 'tlp.weeklyPlan.';

export type StorageErrorKind = 'quota' | 'unavailable' | 'other';

export interface StorageWriteError {
  key: string;
  kind: StorageErrorKind;
  message: string;
  at: string;
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Errores de escritura
// ---------------------------------------------------------------------------

let storageErrors: StorageWriteError[] = [];
const errorListeners = new Set<(errors: StorageWriteError[]) => void>();

function emitErrors(): void {
  for (const l of errorListeners) l(storageErrors);
}

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

export function getStorageErrors(): StorageWriteError[] {
  return storageErrors;
}

export function subscribeStorageErrors(listener: (errors: StorageWriteError[]) => void): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

export function clearStorageErrors(): void {
  if (storageErrors.length === 0) return;
  storageErrors = [];
  emitErrors();
}

function reportError(key: string, err: unknown): void {
  const kind: StorageErrorKind = isQuotaError(err) ? 'quota' : storage() ? 'other' : 'unavailable';
  const message = err instanceof Error ? err.message : String(err);
  storageErrors = [...storageErrors.filter((e) => e.key !== key), { key, kind, message, at: new Date().toISOString() }];
  emitErrors();
}

function clearErrorFor(key: string): void {
  if (!storageErrors.some((e) => e.key === key)) return;
  storageErrors = storageErrors.filter((e) => e.key !== key);
  emitErrors();
}

/** Guarda sin tronar. Regresa false si no se pudo (y deja el error para el aviso). */
export function safeSetItem(key: string, value: string): boolean {
  const s = storage();
  if (!s) {
    reportError(key, new Error('Almacenamiento no disponible'));
    return false;
  }
  try {
    s.setItem(key, value);
    clearErrorFor(key);
    return true;
  } catch (err) {
    reportError(key, err);
    return false;
  }
}

/**
 * Guarda y, si no se pudo, además de dejar el aviso visible lanza el error (para los guardados
 * cuyo llamador ya lo atrapa y avisa al usuario: plantillas, lista de códigos, etc.).
 */
export function setItemOrThrow(key: string, value: string): void {
  if (!safeSetItem(key, value)) {
    const last = storageErrors.find((e) => e.key === key);
    throw new Error(last?.message ?? 'No se pudo guardar (almacenamiento lleno o no disponible)');
  }
}

export function safeGetItem(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function safeRemoveItem(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // nada que hacer
  }
}

/** Todas las claves actuales del storage. */
export function storageKeys(): string[] {
  const s = storage();
  if (!s) return [];
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k !== null) out.push(k);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sobre versionado
// ---------------------------------------------------------------------------

interface Envelope<T> {
  version: number;
  savedAt: string;
  data: T;
}

export function readVersioned<T>(key: string, version: number): T | null {
  const raw = safeGetItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Envelope<T>> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.version !== version || !('data' in parsed)) return null;
    return parsed.data as T;
  } catch {
    return null;
  }
}

export function writeVersioned<T>(key: string, version: number, data: T): boolean {
  const envelope: Envelope<T> = { version, savedAt: new Date().toISOString(), data };
  let text: string;
  try {
    text = JSON.stringify(envelope);
  } catch (err) {
    reportError(key, err);
    return false;
  }
  return safeSetItem(key, text);
}

// ---------------------------------------------------------------------------
// Escritura con debounce + flush
// ---------------------------------------------------------------------------

export interface DebouncedWriter {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
  pending: () => boolean;
}

const writers = new Set<DebouncedWriter>();

export const DEFAULT_PERSIST_DELAY_MS = 250;

export function createDebouncedWriter(write: () => void, delayMs = DEFAULT_PERSIST_DELAY_MS): DebouncedWriter {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const writer: DebouncedWriter = {
    schedule: () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        write();
      }, delayMs);
    },
    flush: () => {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      write();
    },
    cancel: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
    pending: () => timer !== null,
  };
  writers.add(writer);
  return writer;
}

/** Escribe ya todo lo pendiente. */
export function flushAllWriters(): void {
  for (const w of writers) w.flush();
}

/** Descarta lo pendiente sin escribir (antes de sobrescribir el storage con otro estado). */
export function cancelAllWriters(): void {
  for (const w of writers) w.cancel();
}

/** Flush al cerrar/recargar la pestaña o al ocultarla. Regresa cómo desinstalar. */
export function installFlushOnExit(target: Window = window): () => void {
  const onHide = () => flushAllWriters();
  const onVisibility = () => {
    if (target.document.visibilityState === 'hidden') flushAllWriters();
  };
  target.addEventListener('beforeunload', onHide);
  target.addEventListener('pagehide', onHide);
  target.document.addEventListener('visibilitychange', onVisibility);
  return () => {
    target.removeEventListener('beforeunload', onHide);
    target.removeEventListener('pagehide', onHide);
    target.document.removeEventListener('visibilitychange', onVisibility);
  };
}

// ---------------------------------------------------------------------------
// Rehidratación
// ---------------------------------------------------------------------------

let hydrating = 0;
const rehydrators = new Map<string, () => void>();

export function isHydrating(): boolean {
  return hydrating > 0;
}

/** Corre `fn` con la bandera de rehidratación (las suscripciones no deben escribir). */
export function withHydration<T>(fn: () => T): T {
  hydrating += 1;
  try {
    return fn();
  } finally {
    hydrating -= 1;
  }
}

export function registerRehydrator(name: string, fn: () => void): () => void {
  rehydrators.set(name, fn);
  return () => {
    if (rehydrators.get(name) === fn) rehydrators.delete(name);
  };
}

/** Relee el estado de todos los stores desde el storage (tras restaurar). */
export function rehydrateAll(): void {
  withHydration(() => {
    for (const fn of rehydrators.values()) fn();
  });
}

// ---------------------------------------------------------------------------
// Uso de almacenamiento
// ---------------------------------------------------------------------------

export interface StorageUsage {
  totalBytes: number;
  /** De mayor a menor */
  keys: Array<{ key: string; bytes: number }>;
}

/** Bytes aproximados (localStorage guarda UTF-16: 2 bytes por carácter, clave + valor). */
export function storageUsage(): StorageUsage {
  const keys = storageKeys().map((key) => ({ key, bytes: (key.length + (safeGetItem(key)?.length ?? 0)) * 2 }));
  keys.sort((a, b) => b.bytes - a.bytes || a.key.localeCompare(b.key));
  return { totalBytes: keys.reduce((acc, k) => acc + k.bytes, 0), keys };
}

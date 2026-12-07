/**
 * ChangeMemory — registra acciones manuales, toma fotos y restaura (a un punto o un respaldo).
 *
 * - `recordChange`: entrada en la memoria de cambios; cada AUTO_SNAPSHOT_EVERY acciones toma
 *   una foto automática (del estado después de la acción) y la liga a la entrada.
 * - `restoreSnapshot`: guarda foto del estado actual, deja el storage como en la foto,
 *   rehidrata los stores y agrega "Restaurado a <fecha>". Nunca borra la memoria.
 * - `buildBackup` / `restoreBackup`: respaldo .json con todas las claves `tlp_*` y `tlp.*`.
 */

import {
  appendChangeEntry,
  AUDIT_STORAGE_KEY,
  loadAuditLog,
  mergeAuditLogs,
  replaceAuditLog,
  type AuditLogEntry,
  type ChangeInput,
} from './AuditLogRepository';
import {
  getSnapshot,
  listSnapshots,
  mergeSnapshotLists,
  parseSnapshotsRaw,
  saveSnapshots,
  SNAPSHOTS_KEY,
  takeSnapshot,
  writeWorkState,
} from './SnapshotRepository';
import {
  cancelAllWriters,
  flushAllWriters,
  rehydrateAll,
  safeGetItem,
  safeSetItem,
  storageKeys,
} from './WorkStatePersistence';

export const AUTO_SNAPSHOT_EVERY = 25;

let actionsSinceSnapshot = 0;

export function resetAutoSnapshotCounter(): void {
  actionsSinceSnapshot = 0;
}

/** Registra una acción manual. Regresa la entrada guardada. */
export function recordChange(input: ChangeInput): AuditLogEntry {
  let entryInput = input;
  if (input.snapshotId) {
    actionsSinceSnapshot = 0;
  } else {
    actionsSinceSnapshot += 1;
    if (actionsSinceSnapshot >= AUTO_SNAPSHOT_EVERY) {
      const id = takeSnapshot(`Automático (cada ${AUTO_SNAPSHOT_EVERY} acciones)`, 'después');
      actionsSinceSnapshot = 0;
      if (id) entryInput = { ...input, snapshotId: id, snapshotWhen: 'después', mergeKey: undefined };
    }
  }
  return appendChangeEntry(entryInput)[0]!;
}

const fmtDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });

/** Regresa el estado de trabajo a la foto `id`. false si la foto no existe. */
export function restoreSnapshot(id: string): boolean {
  const snap = getSnapshot(id);
  if (!snap) return false;
  const preId = takeSnapshot(`Antes de restaurar a ${fmtDateTime(snap.timestamp)}`, 'antes');
  cancelAllWriters();
  writeWorkState(snap.state);
  rehydrateAll();
  recordChange({
    origin: 'respaldo',
    action: 'SNAPSHOT_RESTORED',
    summary: `Restaurado a ${fmtDateTime(snap.timestamp)} (${snap.reason})`,
    snapshotId: preId ?? undefined,
    snapshotWhen: 'antes',
  });
  return true;
}

// ---------------------------------------------------------------------------
// Respaldo manual
// ---------------------------------------------------------------------------

export interface TlpBackup {
  format: 'tlp-respaldo';
  version: 1;
  createdAt: string;
  keys: Record<string, string>;
}

export const isTlpKey = (key: string): boolean => key.startsWith('tlp_') || key.startsWith('tlp.');

export function buildBackup(): TlpBackup {
  flushAllWriters();
  const keys: Record<string, string> = {};
  for (const key of storageKeys().filter(isTlpKey).sort()) {
    const value = safeGetItem(key);
    if (value !== null) keys[key] = value;
  }
  return { format: 'tlp-respaldo', version: 1, createdAt: new Date().toISOString(), keys };
}

export function backupFileName(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `respaldo_planeador_${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}.json`;
}

const INVALID_BACKUP = 'El archivo no es un respaldo válido del planeador.';

export function parseBackupText(text: string): TlpBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(INVALID_BACKUP);
  }
  const b = parsed as Partial<TlpBackup> | null;
  if (!b || typeof b !== 'object' || b.format !== 'tlp-respaldo' || b.version !== 1 || !b.keys || typeof b.keys !== 'object') {
    throw new Error(INVALID_BACKUP);
  }
  const keys: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.keys)) if (isTlpKey(k) && typeof v === 'string') keys[k] = v;
  return { format: 'tlp-respaldo', version: 1, createdAt: String(b.createdAt ?? ''), keys };
}

function parseLogRaw(raw: string): AuditLogEntry[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as AuditLogEntry[]) : [];
  } catch {
    return [];
  }
}

/**
 * Restaura un respaldo: foto del estado actual, escribe todas sus claves (la memoria de
 * cambios y las fotos se juntan, no se pisan), rehidrata y deja la entrada.
 */
export function restoreBackup(backup: TlpBackup): { keys: number; failed: string[] } {
  const preId = takeSnapshot('Antes de restaurar respaldo', 'antes');
  cancelAllWriters();
  const failed: string[] = [];
  let written = 0;
  for (const [key, value] of Object.entries(backup.keys)) {
    let ok: boolean;
    if (key === AUDIT_STORAGE_KEY) {
      replaceAuditLog(mergeAuditLogs(loadAuditLog(), parseLogRaw(value)));
      ok = true;
    } else if (key === SNAPSHOTS_KEY) {
      ok = saveSnapshots(mergeSnapshotLists(listSnapshots(), parseSnapshotsRaw(value)));
    } else {
      ok = safeSetItem(key, value);
    }
    if (ok) written += 1;
    else failed.push(key);
  }
  rehydrateAll();
  const when = backup.createdAt ? fmtDateTime(backup.createdAt) : 'fecha desconocida';
  recordChange({
    origin: 'respaldo',
    action: 'BACKUP_RESTORED',
    summary: `Respaldo restaurado (del ${when}): ${written} claves${failed.length ? `, ${failed.length} no cupieron` : ''}`,
    snapshotId: preId ?? undefined,
    snapshotWhen: 'antes',
  });
  return { keys: written, failed };
}

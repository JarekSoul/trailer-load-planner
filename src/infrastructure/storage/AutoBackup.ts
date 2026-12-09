/**
 * AutoBackup — respaldo automático MENSUAL a una carpeta de la PC (File System Access API).
 *
 * - El usuario elige la carpeta una sola vez (`chooseBackupFolder`); el permiso sobre ella se
 *   guarda en IndexedDB (el navegador pide reconfirmarlo con un clic cuando se cierra y se abre).
 * - Al abrir la app, `runMonthlyBackup` escribe `respaldo_planeador_mensual_YYYY-MM.json` si en el
 *   mes en curso todavía no se hizo. El archivo es el mismo respaldo .json de Historial
 *   (`buildBackup`), así que "Restaurar respaldo" lo lee tal cual.
 * - Nunca truena: regresa un estado (`ok`, `up-to-date`, `needs-permission`, `no-folder`, ...).
 * - La última fecha y la carpeta se anotan en la llave `tlp_autobackup_v1`.
 */
import { buildBackup, recordChange } from './ChangeMemory';
import { safeGetItem, safeSetItem } from './WorkStatePersistence';
import { markMonthsArchived, pendingArchiveMonths, plansOfMonth } from './GmPlanHistoryRepository';
import { buildMonthlyPlansXlsx, monthlyFileName } from './MonthlyPlansArchive';

export const AUTO_BACKUP_META_KEY = 'tlp_autobackup_v1';

/** Parte mínima de la File System Access API que usamos (los tipos de DOM no la traen toda). */
export interface BackupDirHandle {
  readonly name: string;
  queryPermission(desc: { mode: 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission(desc: { mode: 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle(
    name: string,
    opts: { create: boolean },
  ): Promise<{ createWritable(): Promise<{ write(data: string | Uint8Array): Promise<void>; close(): Promise<void> }> }>;
}

export interface HandleStore {
  get(): Promise<BackupDirHandle | null>;
  set(handle: BackupDirHandle): Promise<void>;
}

export interface AutoBackupMeta {
  /** Mes del último respaldo hecho, "YYYY-MM". */
  lastMonth: string;
  lastAt: string;
  lastFile: string;
  folderName: string;
}

export type AutoBackupStatus =
  | 'ok'
  | 'up-to-date'
  | 'no-folder'
  | 'needs-permission'
  | 'unsupported'
  | 'error';

export interface AutoBackupResult {
  status: AutoBackupStatus;
  fileName?: string;
  /** Excel(es) mensuales de planes del día guardados en esta corrida. */
  planFiles?: string[];
  message?: string;
}

export const monthKey = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export const monthlyBackupFileName = (d: Date): string => `respaldo_planeador_mensual_${monthKey(d)}.json`;

export function loadAutoBackupMeta(): AutoBackupMeta | null {
  try {
    const m = JSON.parse(safeGetItem(AUTO_BACKUP_META_KEY) ?? 'null') as Partial<AutoBackupMeta> | null;
    if (!m || typeof m !== 'object' || typeof m.lastMonth !== 'string') return null;
    return {
      lastMonth: m.lastMonth,
      lastAt: String(m.lastAt ?? ''),
      lastFile: String(m.lastFile ?? ''),
      folderName: String(m.folderName ?? ''),
    };
  } catch {
    return null;
  }
}

export function needsMonthlyBackup(meta: AutoBackupMeta | null, now: Date): boolean {
  return !meta || meta.lastMonth !== monthKey(now);
}

export function isAutoBackupSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

// ---------------------------------------------------------------------------
// Guardado del permiso de carpeta en IndexedDB
// ---------------------------------------------------------------------------

const DB_NAME = 'tlp_autobackup';
const STORE = 'handles';
const HANDLE_KEY = 'dir';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const indexedDbHandleStore: HandleStore = {
  async get() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as BackupDirHandle | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  },
  async set(handle) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

/** Abre el selector de carpetas del sistema y recuerda la elegida. Devuelve su nombre. */
export async function chooseBackupFolder(store: HandleStore = indexedDbHandleStore): Promise<string | null> {
  if (!isAutoBackupSupported()) return null;
  try {
    const picker = (window as unknown as {
      showDirectoryPicker: (o: { id: string; mode: 'readwrite'; startIn: string }) => Promise<BackupDirHandle>;
    }).showDirectoryPicker;
    const handle = await picker({ id: 'tlp-respaldo', mode: 'readwrite', startIn: 'desktop' });
    await store.set(handle);
    return handle.name;
  } catch {
    return null; // el usuario canceló
  }
}

// ---------------------------------------------------------------------------
// Respaldo
// ---------------------------------------------------------------------------

export interface RunOptions {
  now?: Date;
  /** Hacerlo aunque ya exista el del mes (botón "Respaldar ahora"). */
  force?: boolean;
  /** Pedir permiso al navegador (solo válido dentro de un clic del usuario). */
  askPermission?: boolean;
  store?: HandleStore;
}

export async function runMonthlyBackup(opts: RunOptions = {}): Promise<AutoBackupResult> {
  const now = opts.now ?? new Date();
  const store = opts.store ?? indexedDbHandleStore;
  if (!opts.store && !isAutoBackupSupported()) return { status: 'unsupported' };
  try {
    const doJson = Boolean(opts.force) || needsMonthlyBackup(loadAutoBackupMeta(), now);
    // Meses ya cerrados cuyo Excel de planes del día aún no está en la carpeta.
    const pending = pendingArchiveMonths(now);
    if (!doJson && pending.length === 0) return { status: 'up-to-date' };
    const handle = await store.get();
    if (!handle) return { status: 'no-folder' };
    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && opts.askPermission) perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') return { status: 'needs-permission' };

    let fileName: string | undefined;
    if (doJson) {
      fileName = monthlyBackupFileName(now);
      const backup = buildBackup();
      const file = await handle.getFileHandle(fileName, { create: true });
      const writable = await file.createWritable();
      await writable.write(JSON.stringify(backup));
      await writable.close();

      const meta: AutoBackupMeta = {
        lastMonth: monthKey(now),
        lastAt: now.toISOString(),
        lastFile: fileName,
        folderName: handle.name,
      };
      safeSetItem(AUTO_BACKUP_META_KEY, JSON.stringify(meta));
      recordChange({
        origin: 'respaldo',
        action: 'BACKUP_AUTO',
        summary: `Respaldo mensual guardado en la carpeta "${handle.name}": ${fileName} (${Object.keys(backup.keys).length} claves)`,
      });
    }

    const { written: planFiles, failed } = await archiveClosedMonths(handle, pending);
    const warn = failed > 0 ? 'No se pudo guardar el Excel de planes del día de algún mes; se reintenta al abrir la app.' : undefined;
    if (warn && !doJson) return { status: 'error', message: warn };
    return { status: 'ok', fileName, ...(planFiles.length > 0 ? { planFiles } : {}), ...(warn ? { message: warn } : {}) };
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Escribe `planes_diarios_YYYY-MM.xlsx` (una hoja por día) de cada mes cerrado y lo marca como
 * respaldado. Si un mes falla se queda pendiente y se reintenta la próxima vez; no tumba el respaldo.
 */
async function archiveClosedMonths(handle: BackupDirHandle, months: string[]): Promise<{ written: string[]; failed: number }> {
  const written: string[] = [];
  let failed = 0;
  const done: string[] = [];
  for (const month of months) {
    try {
      const bytes = await buildMonthlyPlansXlsx(plansOfMonth(month));
      if (bytes) {
        const name = monthlyFileName(month);
        const file = await handle.getFileHandle(name, { create: true });
        const writable = await file.createWritable();
        await writable.write(bytes);
        await writable.close();
        written.push(name);
        recordChange({
          origin: 'respaldo',
          action: 'BACKUP_AUTO',
          summary: `Planes del día de ${month} guardados en la carpeta "${handle.name}": ${name}`,
        });
      }
      done.push(month); // mes sin filas también cuenta como cerrado
    } catch {
      failed++; // se reintenta en la siguiente corrida
    }
  }
  if (done.length > 0) markMonthsArchived(done);
  return { written, failed };
}

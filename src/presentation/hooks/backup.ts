import { backupFileName, buildBackup, recordChange } from '@presentation/gateway';
import { downloadBlob } from './useExcelImport';

/** Descarga un .json con todas las claves tlp_* / tlp.* y lo anota en la memoria de cambios. */
export function downloadBackup(): { fileName: string; keys: number } {
  const backup = buildBackup();
  const fileName = backupFileName();
  const keys = Object.keys(backup.keys).length;
  downloadBlob(new Blob([JSON.stringify(backup)], { type: 'application/json' }), fileName);
  recordChange({ origin: 'respaldo', action: 'BACKUP_DOWNLOADED', summary: `Respaldo descargado: ${fileName} (${keys} claves)` });
  return { fileName, keys };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

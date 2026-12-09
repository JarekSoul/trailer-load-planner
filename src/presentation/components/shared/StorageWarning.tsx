import { useEffect, useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import { getStorageErrors, subscribeStorageErrors, type StorageWriteError } from '@presentation/gateway';
import { downloadBackup } from '../../hooks/backup';

/**
 * Aviso visible y persistente cuando un guardado falla (nunca en silencio). Se quita solo
 * cuando esa clave se vuelve a guardar bien.
 */
export function StorageWarning() {
  const [errors, setErrors] = useState<StorageWriteError[]>(() => getStorageErrors());
  useEffect(() => subscribeStorageErrors(setErrors), []);
  if (errors.length === 0) return null;
  const quota = errors.some((e) => e.kind === 'quota');
  return (
    <div
      role="alert"
      className="no-print mx-auto mt-3 flex max-w-7xl flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-sm"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
        <div>
          <p className="font-bold">
            {quota ? 'No se pudo guardar (almacenamiento lleno)' : 'No se pudo guardar en este navegador'}
          </p>
          <p className="text-xs text-red-800">
            Lo último que hiciste sigue en pantalla pero no quedó guardado. Descarga un respaldo ahora y libera
            espacio (por ejemplo, plantillas que ya no uses). Revisa el uso en Historial.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => downloadBackup()}
        className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
      >
        <Download className="h-4 w-4" />
        Descargar respaldo
      </button>
    </div>
  );
}

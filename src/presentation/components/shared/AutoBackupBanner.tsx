import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { useAutoBackup } from '../../hooks/useAutoBackup';

/**
 * Aviso discreto del respaldo mensual: solo sale si falta elegir carpeta o dar el permiso que el
 * navegador vuelve a pedir tras cerrarse. Se puede ocultar por esta sesión.
 */
export function AutoBackupBanner() {
  const { status, chooseFolder, grantPermission } = useAutoBackup();
  const [hidden, setHidden] = useState(false);
  if (hidden || (status !== 'no-folder' && status !== 'needs-permission')) return null;
  const needsFolder = status === 'no-folder';
  return (
    <div
      role="status"
      className="no-print mx-auto mt-3 flex max-w-7xl flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 shadow-sm"
    >
      <p>
        {needsFolder
          ? 'Respaldo mensual: elige la carpeta de tu PC donde se guardará (solo una vez).'
          : 'Respaldo mensual: confirma el permiso de la carpeta para hacer el respaldo de este mes.'}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void (needsFolder ? chooseFolder() : grantPermission())}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
        >
          <FolderOpen className="h-4 w-4" />
          {needsFolder ? 'Elegir carpeta' : 'Dar permiso'}
        </button>
        <button type="button" onClick={() => setHidden(true)} className="text-xs font-semibold text-amber-800 hover:underline">
          Ahora no
        </button>
      </div>
    </div>
  );
}

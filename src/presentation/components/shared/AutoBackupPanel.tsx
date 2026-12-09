import { FolderOpen, HardDriveDownload } from 'lucide-react';
import { useAutoBackup } from '../../hooks/useAutoBackup';

const fmt = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
};

/** Sección de Historial: respaldo automático mensual a una carpeta de la PC. */
export function AutoBackupPanel({ onNotify }: { onNotify: (kind: 'success' | 'error', text: string) => void }) {
  const { supported, status, meta, message, chooseFolder, backupNow } = useAutoBackup();
  const notify = (st: string, msg?: string, planFiles?: string[]) =>
    st === 'ok' && msg
      ? onNotify('error', msg)
      : st === 'ok'
      ? onNotify(
          'success',
          planFiles && planFiles.length > 0
            ? `Respaldo guardado en la carpeta, con el Excel de planes del día: ${planFiles.join(', ')}.`
            : 'Respaldo del mes guardado en la carpeta.',
        )
      : onNotify('error', st === 'needs-permission' ? 'Falta dar permiso a la carpeta.' : `No se pudo respaldar${msg ? `: ${msg}` : '.'}`);
  const btn = 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold';
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Respaldo automático mensual">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Respaldo automático mensual</h3>
          {!supported ? (
            <p className="text-xs text-slate-600">Este navegador no permite guardar en una carpeta. Usa Chrome o Edge, o "Descargar respaldo".</p>
          ) : (
            <p className="text-xs text-slate-600">
              {meta
                ? `Carpeta: ${meta.folderName || '—'} · último respaldo: ${fmt(meta.lastAt)} (${meta.lastFile})`
                : 'Aún no hay carpeta elegida. Al abrir la app, el primer día de cada mes se guarda solo ahí un respaldo y un Excel con los planes del día del mes anterior (una hoja por día).'}
            </p>
          )}
          {status === 'needs-permission' && (
            <p className="text-xs font-semibold text-amber-700">Falta confirmar el permiso de la carpeta (botón de abajo).</p>
          )}
          {status === 'error' && <p className="text-xs font-semibold text-red-700">No se pudo respaldar: {message}</p>}
        </div>
        {supported && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void chooseFolder().then((r) => r && notify(r.status, r.message, r.planFiles))}
              className={`${btn} border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}
            >
              <FolderOpen className="h-4 w-4" />
              {meta ? 'Cambiar carpeta' : 'Elegir carpeta'}
            </button>
            <button
              type="button"
              onClick={() => void backupNow().then((r) => notify(r.status, r.message, r.planFiles))}
              disabled={!meta}
              className={`${btn} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <HardDriveDownload className="h-4 w-4" />
              Respaldar ahora
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

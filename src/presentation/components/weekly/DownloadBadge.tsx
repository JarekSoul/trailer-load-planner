import { AlertTriangle, FileCheck2 } from 'lucide-react';
import { CHANGED_AFTER_DOWNLOAD, formatDownloadedAt } from './weekLabels';

/** Estado informativo de la descarga del Plan del Día GM de un día (nunca bloquea nada). */
export interface DownloadStatus {
  downloadedAt: string | null;
  downloads: number;
  changed: boolean;
}

/**
 * Etiqueta "Descargado <fecha/hora>" y, si el plan del día cambió después, el aviso para volver
 * a descargar. `compact`: solo "Cambió después de descargar" (el texto completo va en el title).
 */
export function DownloadBadge({ status, compact = false }: { status: DownloadStatus | null; compact?: boolean }) {
  if (!status) return null;
  const when = formatDownloadedAt(status.downloadedAt);
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid="download-badge">
      <span
        className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800"
        title={`Plan del día descargado ${status.downloads}× (documentos de este día)`}
      >
        <FileCheck2 className="h-2.5 w-2.5" />
        {`Descargado ${when}`.trim()}
      </span>
      {status.changed && (
        <span
          className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
          title={CHANGED_AFTER_DOWNLOAD}
        >
          <AlertTriangle className="h-2.5 w-2.5" />
          {compact ? 'Cambió después de descargar' : CHANGED_AFTER_DOWNLOAD}
        </span>
      )}
    </span>
  );
}

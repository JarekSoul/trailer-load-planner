import { useMemo, useState } from 'react';
import { Download, HardDrive, History, RotateCcw, Upload } from 'lucide-react';
import { type EdiDemandDiff } from '@domain/shipping/EdiDemandDiff';
import { CHANGE_ORIGIN_LABELS, getSnapshot, loadAuditLog, originOf, parseBackupText, restoreBackup, restoreSnapshot, storageUsage, type AuditLogEntry, type ChangeOrigin, type TlpBackup } from '@infrastructure/index';
import { ConfirmDialog } from '../components/weekly/ConfirmDialog';
import { downloadBackup, formatBytes } from '../hooks/backup';
import { AutoBackupPanel } from '../components/shared/AutoBackupPanel';

interface HistoryPageProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

/** Límite aproximado de localStorage por origen en los navegadores comunes. */
const APPROX_LIMIT_BYTES = 5 * 1024 * 1024;
const PAGE = 200;

const ORIGINS = Object.keys(CHANGE_ORIGIN_LABELS) as ChangeOrigin[];

const ORIGIN_STYLE: Record<ChangeOrigin, string> = {
  planeador: 'bg-blue-100 text-blue-800',
  'plan-diario': 'bg-teal-100 text-teal-800',
  edi: 'bg-indigo-100 text-indigo-800',
  documentos: 'bg-amber-100 text-amber-800',
  respaldo: 'bg-slate-200 text-slate-800',
  catalogo: 'bg-emerald-100 text-emerald-800',
};

/** "20261202" o "2026-12-02" → "2026-12-02" */
const normDay = (d: string | undefined): string =>
  !d ? '' : /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d.slice(0, 10);

/** Día local (YYYY-MM-DD) del momento de la entrada. */
function localDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const compact = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
};

function isEdiDiff(v: unknown): v is EdiDemandDiff & { truncated?: number } {
  return !!v && typeof v === 'object' && Array.isArray((v as EdiDemandDiff).changes);
}

type Pending =
  | { kind: 'snapshot'; entry: AuditLogEntry }
  | { kind: 'backup'; fileName: string; backup: TlpBackup };

export function HistoryPage({ onNotify }: HistoryPageProps) {
  const [version, setVersion] = useState(0);
  const [origin, setOrigin] = useState<ChangeOrigin | ''>('');
  const [day, setDay] = useState('');
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [pending, setPending] = useState<Pending | null>(null);

  const entries = useMemo(() => {
    void version;
    return loadAuditLog();
  }, [version]);
  const usage = useMemo(() => {
    void version;
    return storageUsage();
  }, [version]);

  const filtered = useMemo(() => {
    const q = text.trim().toLowerCase();
    return entries.filter((e) => {
      if (origin && originOf(e) !== origin) return false;
      if (day && normDay(e.day) !== day && localDay(e.timestamp) !== day) return false;
      if (q && !`${e.summary} ${e.details ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, origin, day, text]);

  const refresh = () => setVersion((v) => v + 1);

  const handleDownload = () => {
    const { fileName, keys } = downloadBackup();
    onNotify('success', `Respaldo descargado: ${fileName} (${keys} claves).`);
    refresh();
  };

  const handleBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw =
        typeof file.text === 'function' ? await file.text() : new TextDecoder().decode(await file.arrayBuffer());
      setPending({ kind: 'backup', fileName: file.name, backup: parseBackupText(raw) });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'No se pudo leer el respaldo.');
    }
  };

  const confirmPending = () => {
    if (!pending) return;
    if (pending.kind === 'snapshot') {
      const ok = pending.entry.snapshotId ? restoreSnapshot(pending.entry.snapshotId) : false;
      onNotify(ok ? 'success' : 'error', ok ? 'Estado restaurado. La memoria de cambios se conserva.' : 'Ese punto ya no está guardado.');
    } else {
      const res = restoreBackup(pending.backup);
      onNotify(
        res.failed.length ? 'error' : 'success',
        res.failed.length
          ? `Respaldo restaurado, pero ${res.failed.length} claves no cupieron (almacenamiento lleno).`
          : `Respaldo restaurado (${res.keys} claves).`,
      );
    }
    setPending(null);
    refresh();
  };

  const usedPct = Math.min(100, Math.round((usage.totalBytes / APPROX_LIMIT_BYTES) * 100));
  const btn =
    'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold';

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-blue-600" />
            <h2 className="text-lg font-bold text-slate-900">Historial (memoria de cambios)</h2>
            <span className="text-xs text-slate-500">{entries.length.toLocaleString('es-MX')} de 5,000 entradas</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleDownload} className={`${btn} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}>
              <Download className="h-4 w-4" />
              Descargar respaldo
            </button>
            <label className={`${btn} border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}>
              <Upload className="h-4 w-4" />
              Restaurar respaldo
              <input
                type="file"
                accept=".json,application/json"
                aria-label="Restaurar respaldo"
                onChange={(e) => void handleBackupFile(e)}
                className="hidden"
              />
            </label>
          </div>
        </div>

        <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-slate-500" />
            <span>
              Uso de almacenamiento: <strong>{formatBytes(usage.totalBytes)}</strong> de ~{formatBytes(APPROX_LIMIT_BYTES)} ({usedPct}%)
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-slate-200">
            <div
              className={`h-full ${usedPct >= 85 ? 'bg-red-500' : usedPct >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
              style={{ width: `${usedPct}%` }}
            />
          </div>
          {usage.keys.length > 0 && (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Lo que más ocupa:{' '}
              {usage.keys
                .slice(0, 5)
                .map((k) => `${k.key} (${formatBytes(k.bytes)})`)
                .join(' · ')}
            </p>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-slate-700">
            Origen
            <select
              value={origin}
              onChange={(e) => setOrigin(e.target.value as ChangeOrigin | '')}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Todos</option>
              {ORIGINS.map((o) => (
                <option key={o} value={o}>
                  {CHANGE_ORIGIN_LABELS[o]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Día
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="mt-1 block rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Buscar
            <input
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="parte, destino, acción…"
              className="mt-1 block w-60 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </label>
          <span className="pb-1.5 text-xs text-slate-500">{filtered.length.toLocaleString('es-MX')} resultados</span>
        </div>
      </section>

      <AutoBackupPanel onNotify={onNotify} />

      <section className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
        {filtered.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Sin movimientos con esos filtros.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filtered.slice(0, limit).map((e) => (
              <HistoryRow key={e.id} entry={e} onRestore={() => setPending({ kind: 'snapshot', entry: e })} />
            ))}
          </ul>
        )}
        {filtered.length > limit && (
          <div className="p-2 text-center">
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Mostrar más ({(filtered.length - limit).toLocaleString('es-MX')} restantes)
            </button>
          </div>
        )}
      </section>

      {pending && (
        <ConfirmDialog
          messages={
            pending.kind === 'snapshot'
              ? [
                  '¿Restaurar a este punto?',
                  `Se regresa el EDI, el tablero y el planeador a como estaban ${
                    pending.entry.snapshotWhen === 'después' ? 'después' : 'antes'
                  } de: "${pending.entry.summary}".`,
                  'Antes se guarda una foto del estado actual y la memoria de cambios no se borra.',
                ]
              : [
                  `¿Restaurar el respaldo "${pending.fileName}"?`,
                  'Se reemplazan los datos guardados por los del respaldo. Antes se guarda una foto del estado actual en la memoria de cambios.',
                ]
          }
          confirmLabel="Restaurar"
          onConfirm={confirmPending}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}

function HistoryRow({ entry, onRestore }: { entry: AuditLogEntry; onRestore: () => void }) {
  const origin = originOf(entry);
  const before = compact(entry.before);
  const after = compact(entry.after);
  const canRestore = Boolean(entry.snapshotId && getSnapshot(entry.snapshotId));
  const diff = isEdiDiff(entry.diff) ? entry.diff : null;
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-2 py-2 text-xs">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${ORIGIN_STYLE[origin]}`}>
            {CHANGE_ORIGIN_LABELS[origin]}
          </span>
          <span className="font-medium text-slate-800">{entry.summary}</span>
          {entry.details && <span className="text-slate-500">({entry.details})</span>}
        </div>
        <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
          <span>{new Date(entry.timestamp).toLocaleString('es-MX')}</span>
          {entry.day && <span>Día: {normDay(entry.day)}</span>}
          {before !== null && after !== null && (
            <span>
              {before} → {after}
            </span>
          )}
        </div>
        {diff && diff.changes.length > 0 && (
          <details className="text-[11px] text-slate-600">
            <summary className="cursor-pointer">Cambios de demanda ({diff.changes.length + (diff.truncated ?? 0)})</summary>
            <ul className="mt-1 max-h-40 overflow-y-auto pl-3">
              {diff.addedParts.length > 0 && <li>Nuevas: {diff.addedParts.join(', ')}</li>}
              {diff.removedParts.length > 0 && <li>Quitadas: {diff.removedParts.join(', ')}</li>}
              {diff.changes.map((c) => (
                <li key={`${c.day}-${c.partCode}-${c.destination}`}>
                  {normDay(c.day)} · {c.partCode} → {c.destination}: {c.before.toLocaleString('es-MX')} →{' '}
                  {c.after.toLocaleString('es-MX')} pzs
                </li>
              ))}
              {(diff.truncated ?? 0) > 0 && <li>… y {diff.truncated} más</li>}
            </ul>
          </details>
        )}
      </div>
      {canRestore && (
        <button
          type="button"
          onClick={onRestore}
          title={entry.snapshotWhen === 'después' ? 'Estado justo después de esta acción' : 'Estado justo antes de esta acción'}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Restaurar a este punto ({entry.snapshotWhen === 'después' ? 'después' : 'antes'})
        </button>
      )}
    </li>
  );
}

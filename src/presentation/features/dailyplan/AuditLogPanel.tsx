import { History } from 'lucide-react';
import { type AuditLogEntry } from '@presentation/gateway';

/** Bitácora de cambios (últimos 200) que se abre desde el panel GM. */
export function AuditLogPanel({ entries: auditEntries }: { entries: AuditLogEntry[] }) {
  return (

    <div className="no-print rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <History className="h-4 w-4 text-slate-600" />
          Bitácora de cambios (Base de datos local)
        </h3>
<span className="text-[11px] text-slate-500">
          Últimos 200 · el historial completo (con filtros y restaurar) está en la pestaña Historial
        </span>
      </div>
      {auditEntries.length === 0 ? (
        <p className="py-3 text-xs text-slate-500">Sin movimientos registrados aún.</p>
      ) : (
        <div className="mt-2 max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
          {auditEntries.slice(0, 200).map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                  {entry.action}
                </span>
                <span className="font-medium text-slate-800">{entry.summary}</span>
                {entry.details && <span className="text-slate-500">({entry.details})</span>}
              </div>
              <span className="text-[11px] text-slate-400">
                {new Date(entry.timestamp).toLocaleString('es-MX')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  
  );
}

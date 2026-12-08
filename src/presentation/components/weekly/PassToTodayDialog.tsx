import { CalendarCheck, Plus } from 'lucide-react';

export interface PassToTodayOption {
  key: string;
  label: string;
  /** "Agregar camión hoy y cargar": se marca distinto. */
  addsTruck?: boolean;
}

/**
 * "Pasar a hoy": elige a dónde va la carga hoy (camión de la ruta, pendiente de hoy o un
 * camión nuevo). La cantidad se pide después.
 */
export function PassToTodayDialog({
  partCode,
  todayLabel,
  options,
  onPick,
  onCancel,
}: {
  partCode: string;
  /** "LUN 30" */
  todayLabel: string;
  options: PassToTodayOption[];
  onPick: (key: string) => void;
  onCancel: () => void;
}) {
  const btn =
    'flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition hover:shadow-sm';
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Pasar ${partCode} a hoy`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-900">{`Pasar ${partCode} a hoy`}</h3>
          <p className="text-xs text-slate-500">{`¿A dónde va hoy (${todayLabel})?`}</p>
        </div>
        <div className="space-y-1.5">
          {options.map((opt, i) => (
            <button
              key={opt.key}
              type="button"
              autoFocus={i === 0}
              onClick={() => onPick(opt.key)}
              className={`${btn} ${
                opt.addsTruck
                  ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {opt.addsTruck ? (
                <Plus className="h-4 w-4 shrink-0" />
              ) : (
                <CalendarCheck className="h-4 w-4 shrink-0 text-slate-400" />
              )}
              {opt.label}
            </button>
          ))}
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

import { Download, Printer, Redo2, RefreshCw, Save, Sparkles, Undo2 } from 'lucide-react';
import { type TrailerType } from '@domain/entities/TrailerType';
import { TruckCountInput } from '@presentation/components/inputs/TruckCountInput';

interface PlanControlBarProps {
  date: string;
  truckCount: number;
  trailerTypeId: string;
  trailerTypes: TrailerType[];
  hasPlan: boolean;
  historyLength: number;
  futureLength: number;
  onDate: (iso: string) => void;
  onTruckCount: (n: number) => void;
  onTrailerType: (id: string) => void;
  onAutoPlan: () => void;
  onReplan: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onExport: () => void;
}

/** Barra superior del tablero: fecha, camiones, tipo de caja, acomodo, deshacer/rehacer y salidas. */
export function PlanControlBar({
  date, truckCount, trailerTypeId, trailerTypes, hasPlan, historyLength, futureLength,
  onDate, onTruckCount, onTrailerType, onAutoPlan, onReplan, onUndo, onRedo, onSave, onExport,
}: PlanControlBarProps) {
  return (
  <div className="no-print flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-end gap-3">
      <div>
        <label htmlFor="plan-date" className="block text-xs font-semibold text-slate-700">
          Fecha
        </label>
        <input
          id="plan-date"
          type="date"
          value={date}
          onChange={(e) => onDate(e.target.value)}
          className="mt-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
      </div>

      <TruckCountInput
        value={truckCount}
        onChange={(n) => onTruckCount(n)}
      />

      <div>
        <label htmlFor="plan-trailer-type" className="block text-xs font-semibold text-slate-700">
          Tipo de caja
        </label>
        <select
          id="plan-trailer-type"
          value={trailerTypeId}
          onChange={(e) => onTrailerType(e.target.value)}
          className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
        >
          {trailerTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        onClick={onAutoPlan}
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
      >
        <Sparkles className="h-4 w-4" />
        Acomodar en automático
      </button>

      <button
        type="button"
        disabled={!hasPlan}
        onClick={onReplan}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
      >
        <RefreshCw className="h-4 w-4" />
        Reacomodar
      </button>
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={historyLength === 0}
        onClick={onUndo}
        title="Deshacer"
        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
      >
        <Undo2 className="h-4 w-4" />
        Deshacer
      </button>
      <button
        type="button"
        disabled={futureLength === 0}
        onClick={onRedo}
        title="Rehacer"
        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
      >
        <Redo2 className="h-4 w-4" />
      </button>
      <button
        type="button"
        disabled={!hasPlan}
        onClick={onSave}
        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-40"
      >
        <Save className="h-4 w-4" />
        Guardar plan
      </button>
      <button
        type="button"
        disabled={!hasPlan}
        onClick={onExport}
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
      >
        <Download className="h-4 w-4" />
        Exportar Excel
      </button>
      <button
        type="button"
        disabled={!hasPlan}
        onClick={() => window.print()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
      >
        <Printer className="h-4 w-4" />
        Imprimir
      </button>
    </div>
  </div>
  );
}

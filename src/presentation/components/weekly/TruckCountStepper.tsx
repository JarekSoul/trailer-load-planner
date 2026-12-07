import { Minus, Plus } from 'lucide-react';

interface TruckCountStepperProps {
  value: number;
  /** Texto para las etiquetas accesibles, ej. "San Luis Potosí LUN 30". */
  label: string;
  disabled?: boolean;
  onChange: (n: number) => void;
}

export function TruckCountStepper({ value, label, disabled = false, onChange }: TruckCountStepperProps) {
  const btn =
    'flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-label={`Quitar camión ${label}`}
        disabled={disabled || value <= 0}
        onClick={() => onChange(value - 1)}
        className={btn}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span aria-label={`Camiones ${label}`} className="w-6 text-center text-sm font-bold tabular-nums text-slate-900">
        {value}
      </span>
      <button
        type="button"
        aria-label={`Agregar camión ${label}`}
        disabled={disabled}
        onClick={() => onChange(value + 1)}
        className={btn}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

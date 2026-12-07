interface TruckCountInputProps {
  value: number;
  onChange: (count: number) => void;
  disabled?: boolean;
}

export function TruckCountInput({ value, onChange, disabled = false }: TruckCountInputProps) {
  return (
    <div className="space-y-1">
      <label htmlFor="truck-count-input" className="block text-xs font-semibold text-slate-700">
        ¿Cuántos camiones hay hoy?
      </label>
      <input
        id="truck-count-input"
        type="number"
        min={1}
        max={50}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))}
        className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
      />
    </div>
  );
}

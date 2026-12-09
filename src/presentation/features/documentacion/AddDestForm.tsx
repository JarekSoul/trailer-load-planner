import { useState } from 'react';
import { MapPin, Plus, X } from 'lucide-react';

export interface AddDestFormProps {
  onAdd: (name: string) => void;
  onCancel: () => void;
}

export function AddDestForm({ onAdd, onCancel }: AddDestFormProps) {
  const [value, setValue] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed) onAdd(trimmed);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3"
    >
      <MapPin className="h-4 w-4 flex-shrink-0 text-blue-500" />
      <input
        autoFocus
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Nombre del destino (ej. GM FORT WAYNE)"
        className="min-w-0 flex-1 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-400"
      />
      <button
        type="submit"
        disabled={!value.trim()}
        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
      >
        <Plus className="h-4 w-4" />
        Agregar
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg p-1.5 text-slate-400 hover:bg-blue-100 hover:text-slate-600"
      >
        <X className="h-4 w-4" />
      </button>
    </form>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

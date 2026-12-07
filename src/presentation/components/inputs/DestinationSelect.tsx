import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { Destination } from '@domain/entities';

interface DestinationSelectProps {
  destinations: Destination[];
  value: string;
  onChange: (destinationId: string) => void;
  onCreateDestination: (name: string) => Promise<Destination>;
  label?: string;
}

const ADD_NEW_VALUE = '__ADD_NEW__';

export function DestinationSelect({
  destinations,
  value,
  onChange,
  onCreateDestination,
  label = 'Destino',
}: DestinationSelectProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSelectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === ADD_NEW_VALUE) {
      setCreating(true);
      return;
    }
    onChange(val);
  };

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const created = await onCreateDestination(trimmed);
      onChange(created.id);
      setNewName('');
      setCreating(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-semibold text-slate-700">{label}</label>
      <select
        aria-label={label}
        value={creating ? ADD_NEW_VALUE : value}
        onChange={handleSelectChange}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
      >
        <option value="" disabled>
          Selecciona un destino...
        </option>
        {destinations.map((dest) => (
          <option key={dest.id} value={dest.id}>
            {dest.name}
            {dest.unloadOrder !== undefined ? ` (Descarga #${dest.unloadOrder})` : ''}
          </option>
        ))}
        <option value={ADD_NEW_VALUE}>+ Agregar destino</option>
      </select>

      {creating && (
        <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 p-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nombre de planta o cliente..."
            aria-label="Nuevo destino"
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreate();
              }
            }}
          />
          <button
            type="button"
            disabled={saving || !newName.trim()}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Crear
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setNewName('');
            }}
            className="rounded-md px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-200/60"
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import type { Destination, TrailerType } from '@domain/entities';

export function NumericRuleInput({
  value,
  ariaLabel,
  className,
  onValidChange,
}: {
  value: number;
  ariaLabel: string;
  className: string;
  onValidChange: (val: number) => void;
}) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  return (
    <input
      type="number"
      min={1}
      aria-label={ariaLabel}
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const num = Number(next);
        if (Number.isFinite(num) && num > 0) {
          onValidChange(num);
        }
      }}
      onBlur={() => {
        const num = Number(text);
        if (!Number.isFinite(num) || num <= 0) {
          setText(String(value));
        }
      }}
      className={className}
    />
  );
}

export function TrailerTypeRow({
  trailerType,
  onSave,
}: {
  trailerType: TrailerType;
  onSave: (t: TrailerType) => Promise<void>;
}) {
  const [draft, setDraft] = useState<TrailerType>(trailerType);

  return (
    <tr>
      <td className="px-3 py-2 font-mono font-semibold text-slate-800">{draft.id}</td>
      <td className="px-3 py-2">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className="w-36 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          value={draft.lengthIn}
          onChange={(e) => setDraft((d) => ({ ...d, lengthIn: Number(e.target.value) }))}
          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          value={draft.widthIn}
          onChange={(e) => setDraft((d) => ({ ...d, widthIn: Number(e.target.value) }))}
          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          min={1}
          value={draft.palletsWide}
          onChange={(e) => setDraft((d) => ({ ...d, palletsWide: Number(e.target.value) }))}
          className="w-16 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          min={1}
          value={draft.maxDestinations}
          onChange={(e) => setDraft((d) => ({ ...d, maxDestinations: Number(e.target.value) }))}
          className="w-16 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <button
          type="button"
          onClick={() => void onSave(draft)}
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <Save className="h-3.5 w-3.5" />
          Guardar
        </button>
      </td>
    </tr>
  );
}

export function DestinationRow({
  destination,
  onSave,
  onDelete,
}: {
  destination: Destination;
  onSave: (d: Destination) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Destination>(destination);

  useEffect(() => {
    setDraft(destination);
  }, [destination]);

  return (
    <tr>
      <td className="px-3 py-2 font-mono font-semibold text-slate-700">{draft.id}</td>
      <td className="px-3 py-2">
        <input
          type="text"
          aria-label={`Nombre destino ${destination.id}`}
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className="w-56 rounded border border-slate-200 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          min={1}
          aria-label={`Orden destino ${destination.id}`}
          value={draft.unloadOrder ?? ''}
          onChange={(e) =>
            setDraft((d) => ({
              ...d,
              unloadOrder: e.target.value ? Number(e.target.value) : undefined,
            }))
          }
          className="w-24 rounded border border-slate-200 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
        />
      </td>
      <td className="px-3 py-2 text-right">
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Guardar destino ${destination.id}`}
            onClick={() => void onSave(draft)}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Save className="h-3.5 w-3.5" />
            Guardar
          </button>
          <button
            type="button"
            aria-label={`Eliminar destino ${destination.id}`}
            title={`Eliminar destino ${destination.id}`}
            onClick={() => void onDelete()}
            className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </td>
    </tr>
  );
}

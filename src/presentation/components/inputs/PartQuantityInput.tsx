import { useMemo, useState } from 'react';
import { PlusCircle, Search } from 'lucide-react';
import type { PreviewAdditionResultDTO } from '@application/dto';
import type { Destination, PartNumber } from '@domain/entities';
import { DestinationSelect } from './DestinationSelect';

interface PartQuantityInputProps {
  parts: PartNumber[];
  destinations: Destination[];
  selectedPartCode: string;
  selectedDestinationId: string;
  piecesInput: string;
  preview: PreviewAdditionResultDTO | null;
  onPartChange: (code: string) => void;
  onDestinationChange: (destId: string) => void;
  onPiecesChange: (pieces: string) => void;
  onPiecesHoverChange: (hovering: boolean) => void;
  onCreateDestination: (name: string) => Promise<Destination>;
  onAdd: () => void;
}

export function PartQuantityInput({
  parts,
  destinations,
  selectedPartCode,
  selectedDestinationId,
  piecesInput,
  preview,
  onPartChange,
  onDestinationChange,
  onPiecesChange,
  onPiecesHoverChange,
  onCreateDestination,
  onAdd,
}: PartQuantityInputProps) {
  const [search, setSearch] = useState('');

  const filteredParts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return parts;
    return parts.filter(
      (p) => p.code.toLowerCase().includes(q) || p.description.toLowerCase().includes(q),
    );
  }, [parts, search]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onAdd();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <h2 className="text-sm font-bold text-slate-900">Capturar carga</h2>

      <div className="space-y-1.5">
        <label className="block text-xs font-semibold text-slate-700">Número de parte</label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar código o descripción..."
            aria-label="Buscar número de parte"
            className="mb-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          />
        </div>
        <select
          aria-label="Número de parte"
          value={selectedPartCode}
          onChange={(e) => onPartChange(e.target.value)}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        >
          {filteredParts.length === 0 ? (
            <option value="">Sin coincidencias</option>
          ) : (
            filteredParts.map((part) => (
              <option key={part.code} value={part.code}>
                {part.code} — {part.description} ({part.fillRule.palletsPerFullTrailer} tar. ={' '}
                {part.fillRule.piecesPerFullTrailer.toLocaleString('es-MX')} pzs)
              </option>
            ))
          )}
        </select>
      </div>

      <div
        className="space-y-1.5"
        onMouseEnter={() => onPiecesHoverChange(true)}
        onMouseLeave={() => onPiecesHoverChange(false)}
      >
        <label htmlFor="pieces-input" className="block text-xs font-semibold text-slate-700">
          Piezas
        </label>
        <input
          id="pieces-input"
          type="number"
          min={1}
          step="any"
          value={piecesInput}
          onChange={(e) => onPiecesChange(e.target.value)}
          onFocus={() => onPiecesHoverChange(true)}
          onBlur={() => onPiecesHoverChange(false)}
          placeholder="Ej. 8200"
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />

        {preview && preview.palletsNeeded > 0 && (
          <div
            className={`rounded-lg border px-2.5 py-2 text-xs ${
              preview.wouldOverfill || preview.wouldExceedDestinations
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-blue-200 bg-blue-50 text-blue-900'
            }`}
          >
            <div className="font-semibold">
              Vista previa: {preview.palletsNeeded} tarima{preview.palletsNeeded === 1 ? '' : 's'} (
              +{preview.addedOccupancyPercent}% → {preview.projectedOccupancyPercent}%)
            </div>
            {preview.wouldOverfill && (
              <div className="mt-0.5 text-[11px] font-medium text-red-700">
                Sobrecupo proyectado (&gt; 100%).
              </div>
            )}
            {preview.wouldExceedDestinations && (
              <div className="mt-0.5 text-[11px] font-medium text-red-700">
                Excedería el máximo de destinos del trailer.
              </div>
            )}
          </div>
        )}
      </div>

      <DestinationSelect
        destinations={destinations}
        value={selectedDestinationId}
        onChange={onDestinationChange}
        onCreateDestination={onCreateDestination}
      />

      <button
        type="submit"
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
      >
        <PlusCircle className="h-4 w-4" />
        Agregar al trailer
      </button>
    </form>
  );
}

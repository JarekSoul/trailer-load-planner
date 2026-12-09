import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { normPart } from '@domain/weekly/WeeklyPlanModel';
import { rulePiecesPerPallet } from '@domain/shipping/GmShippingRules';
import { type PartChoice } from '@domain/weekly/WeeklyPartChoices';

const fmt = (n: number) => n.toLocaleString('es-MX');
const MAX_RESULTS = 12;

export interface AddPieceTruckOption {
  /** id del camión, o null = camión nuevo de la ruta ese día. */
  truckId: string | null;
  label: string;
}

/**
 * "+ Agregar pieza" (Ronda 5): cualquier pieza a un camión del día y ruta, haya o no demanda.
 * Mismo esquema que "¿Con qué pieza lo lleno?": destacadas de la ruta (con pendiente del día y
 * de la semana) y buscador de cualquier pieza del catálogo / lista de códigos (también se puede
 * escribir una pieza nueva). Después la cantidad en piezas o, si la pieza tiene piezas por
 * tarima conocidas, en tarimas; y el camión (o "Camión nuevo").
 */
export function AddPieceDialog({
  title,
  choices,
  searchParts,
  destinations,
  trucks,
  onPick,
  onCancel,
}: {
  /** "Orion · MIÉ 2" */
  title: string;
  choices: PartChoice[];
  searchParts: string[];
  /** Destinos GM de la ruta (el primero es el de omisión). */
  destinations: string[];
  trucks: AddPieceTruckOption[];
  onPick: (partCode: string, gmDestination: string, pieces: number, truckId: string | null) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const [part, setPart] = useState<{ partCode: string; gmDestination: string } | null>(null);
  const [dest, setDest] = useState(destinations[0] ?? '');
  const [pieces, setPieces] = useState('');
  const [pallets, setPallets] = useState('');
  const [truckIdx, setTruckIdx] = useState(0);
  const multiDest = destinations.length > 1;

  const q = query.trim().toUpperCase();
  const results = useMemo(
    () => (q ? searchParts.filter((p) => p.toUpperCase().includes(q)).slice(0, MAX_RESULTS) : []),
    [q, searchParts],
  );
  const typedIsNew = q !== '' && !searchParts.some((p) => p.toUpperCase() === q);

  const ppp = part ? rulePiecesPerPallet(part.partCode, part.gmDestination) : undefined;
  const nPieces = Math.floor(Number(pieces));
  const nPallets = Math.floor(Number(pallets));
  const total =
    pieces.trim() !== '' && Number.isFinite(nPieces) && nPieces > 0
      ? nPieces
      : ppp && pallets.trim() !== '' && Number.isFinite(nPallets) && nPallets > 0
        ? nPallets * ppp
        : 0;
  const btn = 'w-full rounded-lg border px-3 py-2 text-left text-sm transition hover:shadow-sm';
  const choose = (partCode: string, gmDestination: string) => setPart({ partCode: normPart(partCode), gmDestination });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Agregar pieza"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        className="flex max-h-[90vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-900">Agregar pieza</h3>
          <p className="text-xs text-slate-500">{`${title} · aunque no haya demanda del EDI`}</p>
        </div>

        {part ? (
          <form
            noValidate
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (total > 0) onPick(part.partCode, part.gmDestination, total, trucks[truckIdx]?.truckId ?? null);
            }}
          >
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-sm font-semibold text-slate-900">{part.partCode}</span>
              <span className="text-xs text-slate-500">{part.gmDestination}</span>
              <button
                type="button"
                onClick={() => setPart(null)}
                className="ml-auto text-[11px] font-semibold text-blue-700 hover:underline"
              >
                Cambiar pieza
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                Piezas
                <input
                  type="number"
                  min={1}
                  step={1}
                  autoFocus
                  value={pieces}
                  aria-label="Piezas"
                  onChange={(e) => {
                    setPieces(e.target.value);
                    setPallets('');
                  }}
                  className="w-24 rounded border border-slate-200 px-1.5 py-1 text-sm tabular-nums text-slate-800"
                />
              </label>
              {ppp && ppp > 0 ? (
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  o tarimas
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={pallets}
                    aria-label="Tarimas"
                    onChange={(e) => {
                      setPallets(e.target.value);
                      setPieces('');
                    }}
                    className="w-20 rounded border border-slate-200 px-1.5 py-1 text-sm tabular-nums text-slate-800"
                  />
                  <span className="text-slate-400">{`(${fmt(ppp)} pzs c/u)`}</span>
                </label>
              ) : (
                <span className="text-[11px] text-slate-400">Sin piezas por tarima registradas: en piezas.</span>
              )}
            </div>
            {trucks.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                Camión
                <select
                  value={truckIdx}
                  aria-label="Camión"
                  onChange={(e) => setTruckIdx(Number(e.target.value))}
                  className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-800"
                >
                  {trucks.map((t, i) => (
                    <option key={t.truckId ?? 'nuevo'} value={i}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {trucks.length === 1 && <p className="text-[11px] text-slate-500">{`A: ${trucks[0]!.label}`}</p>}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={total <= 0}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
              >
                Agregar
              </button>
              {total > 0 && <span className="text-xs tabular-nums text-slate-500">{`${fmt(total)} pzs`}</span>}
            </div>
          </form>
        ) : (
          <>
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Destacadas para esta ruta</div>
              {choices.length === 0 ? (
                <p className="text-xs text-slate-500">Sin piezas registradas para esta ruta: búscala abajo.</p>
              ) : (
                <div className="space-y-1.5">
                  {choices.map((c) => (
                    <button
                      key={`${c.partCode}|${c.gmDestination}`}
                      type="button"
                      data-testid="add-piece-choice"
                      onClick={() => choose(c.partCode, c.gmDestination)}
                      className={`${btn} border-slate-200 bg-white hover:bg-slate-50`}
                    >
                      <span className="font-semibold text-slate-900">{c.partCode}</span>
                      {multiDest && <span className="text-xs text-slate-500">{` · ${c.gmDestination}`}</span>}
                      <span className="block text-[11px] text-slate-500">
                        {`Pendiente: este día ${fmt(c.pendingToday)} pzs · semana ${fmt(c.pendingWeek)} pzs`}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5 border-t border-slate-100 pt-3">
              <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={query}
                  placeholder="Buscar cualquier pieza…"
                  aria-label="Buscar cualquier pieza"
                  onChange={(e) => setQuery(e.target.value)}
                  className="flex-1 text-sm text-slate-800 outline-none"
                />
              </label>
              {multiDest && (
                <label className="flex items-center gap-1 text-xs text-slate-600">
                  Destino
                  <select
                    value={dest}
                    aria-label="Destino"
                    onChange={(e) => setDest(e.target.value)}
                    className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-800"
                  >
                    {destinations.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(results.length > 0 || typedIsNew) && (
                <div role="list" aria-label="Resultados" className="flex flex-wrap gap-1.5">
                  {results.map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="listitem"
                      onClick={() => choose(p, dest)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      {p}
                    </button>
                  ))}
                  {typedIsNew && (
                    <button
                      type="button"
                      aria-label={`Usar ${q}`}
                      onClick={() => choose(q, dest)}
                      className="rounded-md border border-dashed border-blue-300 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                    >
                      {`Usar "${q}"`}
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}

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

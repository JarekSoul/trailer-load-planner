import { useMemo, useState } from 'react';
import { Search, Wand2 } from 'lucide-react';
import { rulePiecesPerPallet } from '@domain/shipping/GmShippingRules';
import { type PartChoice } from '@domain/weekly/WeeklyPartChoices';

const fmt = (n: number) => n.toLocaleString('es-MX');
const MAX_RESULTS = 12;

/**
 * "¿Con qué pieza lo lleno?" (Llenar / Llenar a la mitad):
 * - Destacadas: las piezas que normalmente van a la ruta, con su pendiente de hoy y de la semana.
 * - "Automático (como antes)": el Llenar de siempre.
 * - Buscador para cualquier pieza del catálogo; si la ruta tiene varios destinos se elige uno.
 * Si la pieza no tiene piezas por tarima conocidas, pide cuántas piezas cargar.
 */
export function FillPartDialog({
  target,
  truckName,
  choices,
  searchParts,
  destinations,
  onAuto,
  onPick,
  onCancel,
}: {
  target: 1 | 0.5;
  /** "Camión 1 San Luis Potosí" */
  truckName: string;
  choices: PartChoice[];
  /** Todas las partes del catálogo (lista de códigos GM + partes de la app + EDI). */
  searchParts: string[];
  /** Destinos GM de la ruta del camión. */
  destinations: string[];
  onAuto: () => void;
  onPick: (partCode: string, gmDestination: string, pieces?: number) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [dest, setDest] = useState(destinations[0] ?? '');
  const [askPieces, setAskPieces] = useState<{ partCode: string; gmDestination: string } | null>(null);
  const [count, setCount] = useState('');
  const multiDest = destinations.length > 1;

  const results = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    return searchParts.filter((p) => p.toUpperCase().includes(q)).slice(0, MAX_RESULTS);
  }, [query, searchParts]);

  const pick = (partCode: string, gmDestination: string) => {
    const ppp = rulePiecesPerPallet(partCode, gmDestination);
    if (!ppp || ppp <= 0) {
      setAskPieces({ partCode, gmDestination });
      return;
    }
    onPick(partCode, gmDestination);
  };

  const n = Math.floor(Number(count));
  const validCount = count.trim() !== '' && Number.isFinite(n) && n >= 1;
  const btn = 'w-full rounded-lg border px-3 py-2 text-left text-sm transition hover:shadow-sm';
  const goal = target === 1 ? 'Llenar (100 %)' : 'Llenar a la mitad (50 %)';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="¿Con qué pieza lo lleno?"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        className="flex max-h-[90vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-900">¿Con qué pieza lo lleno?</h3>
          <p className="text-xs text-slate-500">{`${goal} · ${truckName}`}</p>
        </div>

        {askPieces ? (
          <form
            noValidate
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (validCount) onPick(askPieces.partCode, askPieces.gmDestination, n);
            }}
          >
            <p className="text-xs text-slate-600">
              {`${askPieces.partCode} no tiene piezas por tarima registradas. ¿Cuántas piezas cargo?`}
            </p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                step={1}
                autoFocus
                value={count}
                aria-label={`Piezas de ${askPieces.partCode} a cargar`}
                onChange={(e) => setCount(e.target.value)}
                className="w-28 rounded border border-slate-200 px-1.5 py-1 text-sm tabular-nums text-slate-800"
              />
              <button
                type="submit"
                disabled={!validCount}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
              >
                Llenar
              </button>
            </div>
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={onAuto}
              className={`${btn} flex items-center gap-2 border-slate-300 bg-slate-50 font-semibold text-slate-800 hover:bg-slate-100`}
            >
              <Wand2 className="h-4 w-4 text-slate-500" />
              Automático (como antes)
            </button>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                Destacadas para esta ruta
              </div>
              {choices.length === 0 ? (
                <p className="text-xs text-slate-500">Sin piezas registradas para esta ruta.</p>
              ) : (
                <div data-testid="fill-choices" className="space-y-1.5">
                  {choices.map((c) => (
                    <button
                      key={`${c.partCode}|${c.gmDestination}`}
                      type="button"
                      data-testid="fill-choice"
                      onClick={() => pick(c.partCode, c.gmDestination)}
                      className={`${btn} border-slate-200 bg-white hover:bg-slate-50`}
                    >
                      <span className="font-semibold text-slate-900">{c.partCode}</span>
                      {multiDest && <span className="text-xs text-slate-500">{` · ${c.gmDestination}`}</span>}
                      <span className="block text-[11px]">
                        <span className={c.pendingToday > 0 ? 'font-semibold text-red-700' : 'text-slate-500'}>
                          {`Hoy ${fmt(c.pendingToday)} pzs`}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span className={c.pendingWeek > 0 ? 'text-red-700' : 'text-slate-500'}>
                          {`Semana ${fmt(c.pendingWeek)} pzs`}
                        </span>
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
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setChosen(null);
                  }}
                  className="flex-1 text-sm text-slate-800 outline-none"
                />
              </label>
              {query.trim() !== '' && results.length === 0 && (
                <p className="text-xs text-slate-500">Ninguna pieza coincide.</p>
              )}
              {results.length > 0 && !chosen && (
                <div role="list" aria-label="Resultados" className="flex flex-wrap gap-1.5">
                  {results.map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="listitem"
                      onClick={() => (multiDest ? setChosen(p) : pick(p, destinations[0] ?? ''))}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
              {chosen && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{chosen}</span>
                  <label className="flex items-center gap-1 text-xs text-slate-600">
                    Destino
                    <select
                      value={dest}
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
                  <button
                    type="button"
                    onClick={() => pick(chosen, dest)}
                    className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    {`Llenar con ${chosen}`}
                  </button>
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

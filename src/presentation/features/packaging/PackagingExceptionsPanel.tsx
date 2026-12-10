import { useMemo, useState } from 'react';
import { PackageOpen, Plus } from 'lucide-react';
import type { EdiOrder } from '@domain/shipping/EdiOrder';
import {
  describeSplits,
  findPackagingException,
  splitsPallets,
  splitsPieces,
  validateSplits,
  type PackagingException,
  type PackagingSplit,
} from '@domain/shipping/PackagingException';
import {
  buildGmDailyPlanRows,
  getSavedGmPlan,
  loadGmCodeList,
  loadPackagingExceptions,
  removePackagingException,
  savePackagingException,
} from '@presentation/gateway';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';

export interface PackagingDay {
  /** Fecha de entrega "YYYY-MM-DD" */
  iso: string;
  label: string;
  orders: EdiOrder[];
}

interface Props {
  days: PackagingDay[];
  /** Avisa que se guardó o quitó una excepción de ese día (para refrescar pantallas). */
  onChanged?: (iso: string) => void;
}

interface TruckRef {
  iso: string;
  partCode: string;
  gmDestination: string;
  truckIndex: number;
  plannedPieces: number;
}

interface DraftRow {
  pallets: string;
  ppp: string;
}

const fmt = (n: number) => n.toLocaleString('en-US');
const BLANK_ROWS = (): DraftRow[] => [
  { pallets: '', ppp: '' },
  { pallets: '', ppp: '' },
];
const keyOf = (t: TruckRef) => `${t.iso}|${t.partCode}|${t.gmDestination}|${t.truckIndex}`;

/** Lo que se captura: renglones llenos; los vacíos se ignoran. */
function draftToSplits(rows: DraftRow[]): PackagingSplit[] {
  return rows
    .filter((r) => r.pallets.trim() !== '' || r.ppp.trim() !== '')
    .map((r) => ({ pallets: Number(r.pallets), piecesPerPallet: Number(r.ppp) }));
}

/**
 * "Excepciones de empaque": un camión de un día salió con otro empaque (p. ej. tarimas de madera,
 * 42 × 30 en lugar de 56 × 25). Aplica solo a ese camión y fecha; lo que no se mandó queda pendiente.
 */
export function PackagingExceptionsPanel({ days, onChanged }: Props) {
  const parts = useCatalogStore((s) => s.parts);
  const [version, setVersion] = useState(0);
  /** Los camiones solo se calculan con el panel abierto: la página se redibuja mucho y esto no debe costarle. */
  const [isOpen, setIsOpen] = useState(false);
  const [editing, setEditing] = useState<TruckRef | null>(null);
  const [draft, setDraft] = useState<DraftRow[]>(BLANK_ROWS());
  const [error, setError] = useState<string | null>(null);

  const trucks = useMemo(() => {
    const gmCodes = loadGmCodeList();
    if (!isOpen) return [];
    const partCapacities = Object.fromEntries(parts.map((p) => [p.code, p.fillRule.piecesPerFullTrailer]));
    return days.map((d) => {
      if (d.orders.length === 0 || gmCodes.length === 0) return { day: d, list: [] as TruckRef[] };
      const { rows } = buildGmDailyPlanRows({
        orders: d.orders,
        gmCodes,
        deliveryDate: d.iso,
        counters: { GMS: 1, GMP: 1, GMM: 1, GMU: 1 },
        partCapacities,
      });
      const seen = new Map<string, number>();
      const list = rows.map((r): TruckRef => {
        const k = `${r.partCode}|${r.gmDestination}`;
        const idx = seen.get(k) ?? 0;
        seen.set(k, idx + 1);
        return { iso: d.iso, partCode: r.partCode, gmDestination: r.gmDestination, truckIndex: idx, plannedPieces: r.pieces };
      });
      return { day: d, list };
    });
  }, [days, parts, isOpen]);

  const exceptions = useMemo(() => {
    void version;
    return days.flatMap((d) => loadPackagingExceptions(d.iso));
  }, [days, version]);

  if (days.every((d) => d.orders.length === 0)) return null;

  const open = (t: TruckRef) => {
    const current = findPackagingException(exceptions, t.iso, t.partCode, t.gmDestination, t.truckIndex);
    setEditing(t);
    setError(null);
    setDraft(
      current
        ? [
            ...current.splits.map((s) => ({ pallets: String(s.pallets), ppp: String(s.piecesPerPallet) })),
            ...(current.splits.length < 2 ? [{ pallets: '', ppp: '' }] : []),
          ]
        : BLANK_ROWS(),
    );
  };

  const setCell = (i: number, field: keyof DraftRow, value: string) =>
    setDraft((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));

  const splits = draftToSplits(draft);
  const problem = validateSplits(splits);
  const realPieces = splitsPieces(splits);

  const save = () => {
    if (!editing || problem) {
      setError(problem);
      return;
    }
    const ex: PackagingException = {
      date: editing.iso,
      partCode: editing.partCode,
      gmDestination: editing.gmDestination,
      truckIndex: editing.truckIndex,
      splits,
    };
    try {
      savePackagingException(ex);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar la excepción.');
      return;
    }
    setEditing(null);
    setVersion((v) => v + 1);
    onChanged?.(editing.iso);
  };

  const remove = (t: TruckRef) => {
    removePackagingException(t.iso, t.partCode, t.gmDestination, t.truckIndex);
    setEditing(null);
    setVersion((v) => v + 1);
    onChanged?.(t.iso);
  };

  return (
    <details
      onToggle={(e) => setIsOpen(e.currentTarget.open)}
      className="no-print rounded-xl border border-amber-200 bg-amber-50/40 p-4 shadow-sm"
    >
      <summary className="cursor-pointer text-sm font-bold text-slate-900">
        <PackageOpen className="mr-1 inline h-4 w-4 text-amber-600" />
        Excepciones de empaque ({exceptions.length} activas) — clic para cambiar el empaque de un camión
      </summary>
      <p className="mt-2 text-xs text-slate-600">
        Para un camión que salió con otro empaque (p. ej. tarimas de madera: 42 × 30 en lugar de 56 × 25). Solo vale
        para ese camión y esa fecha. Las piezas que no se mandaron quedan pendientes. Después de guardar, vuelve a
        descargar el plan de ese día para que Excel, packing list, ASN y etiquetas lo usen.
      </p>
      <div className="mt-3 space-y-3">
        {trucks.map(({ day, list }) =>
          list.length === 0 ? null : (
            <div key={day.iso}>
              <h4 className="text-xs font-semibold text-slate-700">{day.label}</h4>
              {getSavedGmPlan(day.iso)?.downloads ? (
                <p className="text-[11px] text-amber-700">Este día ya se descargó: vuelve a descargarlo después de guardar.</p>
              ) : null}
              <ul className="mt-1 space-y-1">
                {list.map((t) => {
                  const ex = findPackagingException(exceptions, t.iso, t.partCode, t.gmDestination, t.truckIndex);
                  const isEditing = editing !== null && keyOf(editing) === keyOf(t);
                  return (
                    <li key={keyOf(t)} className="rounded-lg border border-slate-200 bg-white p-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold">{t.partCode}</span>
                        <span className="text-slate-500">
                          {t.gmDestination} · camión {t.truckIndex + 1} · {fmt(t.plannedPieces)} pzs
                        </span>
                        {ex && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                            Excepción: {describeSplits(ex.splits)} ({fmt(splitsPieces(ex.splits))} pzs)
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => open(t)}
                          className="ml-auto rounded-md border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Cambiar empaque
                        </button>
                        {ex && !isEditing && (
                          <button
                            type="button"
                            onClick={() => remove(t)}
                            className="rounded-md border border-rose-200 px-2 py-1 font-medium text-rose-700 hover:bg-rose-50"
                          >
                            Quitar excepción
                          </button>
                        )}
                      </div>
                      {isEditing && (
                        <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                          {draft.map((r, i) => (
                            <div key={i} className="flex items-center gap-2">
                              <label className="flex items-center gap-1">
                                <span className="text-slate-500">Tarimas</span>
                                <input
                                  aria-label={`Tarimas renglón ${i + 1}`}
                                  inputMode="numeric"
                                  value={r.pallets}
                                  onChange={(e) => setCell(i, 'pallets', e.target.value)}
                                  className="w-16 rounded border border-slate-300 px-1.5 py-1"
                                />
                              </label>
                              <span>×</span>
                              <label className="flex items-center gap-1">
                                <span className="text-slate-500">Piezas por tarima</span>
                                <input
                                  aria-label={`Piezas por tarima renglón ${i + 1}`}
                                  inputMode="numeric"
                                  value={r.ppp}
                                  onChange={(e) => setCell(i, 'ppp', e.target.value)}
                                  className="w-16 rounded border border-slate-300 px-1.5 py-1"
                                />
                              </label>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => setDraft((rows) => [...rows, { pallets: '', ppp: '' }])}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Plus className="h-3 w-3" /> Agregar renglón
                          </button>
                          {!problem && (
                            <p className="font-semibold text-slate-800">
                              {fmt(realPieces)} pzs · {fmt(splitsPallets(splits))} tarimas
                              {realPieces < t.plannedPieces && (
                                <span className="text-amber-700">
                                  {' '}
                                  · plan {fmt(t.plannedPieces)}, faltan {fmt(t.plannedPieces - realPieces)} (pasan a pendientes)
                                </span>
                              )}
                              {realPieces > t.plannedPieces && (
                                <span className="text-rose-700">
                                  {' '}
                                  · plan {fmt(t.plannedPieces)}: ojo, son {fmt(realPieces - t.plannedPieces)} de más
                                </span>
                              )}
                            </p>
                          )}
                          {error && <p className="text-rose-700">{error}</p>}
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={save}
                              disabled={problem !== null}
                              className="rounded-md bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
                            >
                              Guardar excepción
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditing(null)}
                              className="rounded-md border border-slate-300 px-3 py-1 text-slate-700 hover:bg-slate-50"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ),
        )}
      </div>
    </details>
  );
}

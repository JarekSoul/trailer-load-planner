import { useState } from 'react';

const fmt = (n: number) => n.toLocaleString('es-MX');

/**
 * Selector de cantidad al mover un bloque: medio camión / camión completo / todas
 * (ya topadas y sin repetidas, ver quantityOptions) o un número libre de piezas.
 * Con `piecesPerPallet` (carga suelta: Springhill / Factory Zero) también se puede escribir un
 * número libre de tarimas (tarimas × piezas por tarima, topado en el bloque).
 */
export function QuantityDialog({
  partCode,
  destLabel,
  options,
  piecesPerPallet,
  onPick,
  onCancel,
}: {
  partCode: string;
  /** "Camión 1 · LUN 30", "Pendiente MAR 1", "Quitar (no se embarca)" */
  destLabel: string;
  options: { half?: number; full?: number; all: number };
  /** Carga suelta: permite elegir en tarimas (además de piezas). */
  piecesPerPallet?: number;
  onPick: (pieces: number) => void;
  onCancel: () => void;
}) {
  const [count, setCount] = useState(String(options.all));
  const n = Math.floor(Number(count));
  const valid = Number.isFinite(n) && n >= 1;
  const ppp = piecesPerPallet && piecesPerPallet > 0 ? piecesPerPallet : null;
  const allPallets = ppp ? Math.ceil(options.all / ppp) : 0;
  const [palletCount, setPalletCount] = useState(String(allPallets));
  const np = Math.floor(Number(palletCount));
  const validPallets = Number.isFinite(np) && np >= 1;
  const btn =
    'w-full rounded-lg border px-3 py-2 text-left text-sm font-semibold transition hover:shadow-sm';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Cuántas piezas de ${partCode}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-900">{`¿Cuántas piezas de ${partCode}?`}</h3>
          <p className="text-xs text-slate-500">{`A: ${destLabel}`}</p>
        </div>
        <div className="space-y-1.5">
          {options.half !== undefined && (
            <button
              type="button"
              onClick={() => onPick(options.half!)}
              className={`${btn} border-slate-200 bg-white text-slate-800 hover:bg-slate-50`}
            >{`Medio camión (${fmt(options.half)} pzs)`}</button>
          )}
          {options.full !== undefined && (
            <button
              type="button"
              onClick={() => onPick(options.full!)}
              className={`${btn} border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
            >{`Camión completo (${fmt(options.full)} pzs)`}</button>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => onPick(options.all)}
            className={`${btn} border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100`}
          >{`Todas las piezas (${fmt(options.all)} pzs)`}</button>
        </div>
        {/* Sin validación del navegador: un número mayor que el bloque se topa en el bloque. */}
        <form
          noValidate
          className="flex items-center gap-2 border-t border-slate-100 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onPick(Math.min(n, options.all));
          }}
        >
          <label className="flex flex-1 items-center gap-1.5 text-xs font-medium text-slate-600">
            Piezas
            <input
              type="number"
              min={1}
              max={options.all}
              step={1}
              value={count}
              aria-label={`Piezas de ${partCode} a mover`}
              onChange={(e) => setCount(e.target.value)}
              className="w-24 rounded border border-slate-200 px-1.5 py-1 text-sm tabular-nums text-slate-800"
            />
            <span className="text-slate-400">{`de ${fmt(options.all)}`}</span>
          </label>
          <button
            type="submit"
            disabled={!valid}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
          >
            Mover
          </button>
        </form>
        {ppp && (
          <form
            noValidate
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (validPallets) onPick(Math.min(np * ppp, options.all));
            }}
          >
            <label className="flex flex-1 items-center gap-1.5 text-xs font-medium text-slate-600">
              Tarimas
              <input
                type="number"
                min={1}
                max={allPallets}
                step={1}
                value={palletCount}
                aria-label={`Tarimas de ${partCode} a mover`}
                onChange={(e) => setPalletCount(e.target.value)}
                className="w-24 rounded border border-slate-200 px-1.5 py-1 text-sm tabular-nums text-slate-800"
              />
              <span className="text-slate-400">{`de ${fmt(allPallets)} (${fmt(ppp)} pzs c/u)`}</span>
            </label>
            <button
              type="submit"
              disabled={!validPallets}
              aria-label="Mover tarimas"
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
            >
              Mover
            </button>
          </form>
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

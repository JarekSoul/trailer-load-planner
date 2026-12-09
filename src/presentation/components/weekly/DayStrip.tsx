import { useEffect, useRef, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { ArrowRightLeft } from 'lucide-react';
import type { MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import type { Ymd } from '@domain/weekly/WeekCalendar';
import { DownloadBadge, type DownloadStatus } from './DownloadBadge';
import { dayLabel } from './weekLabels';

export interface MenuDay {
  day: Ymd;
  label: string;
}

/** Destino de drop: lleva el bloque a pendiente de ese día. Ningún día se bloquea. */
function DayDropZone({ day, status, current }: { day: Ymd; status: DownloadStatus | null; current: boolean }) {
  const target: MoveTarget = { kind: 'pending', day };
  const { setNodeRef, isOver } = useDroppable({ id: `day:${day}`, data: { target } });
  return (
    <div
      ref={setNodeRef}
      data-testid={`day-drop-${day}`}
      className={`flex min-w-[4.5rem] flex-1 flex-col items-center gap-0.5 rounded-lg border-2 border-dashed px-2 py-1.5 text-xs font-bold transition ${
        isOver
          ? 'border-blue-500 bg-blue-50 text-blue-800'
          : current
            ? 'border-blue-300 bg-white text-blue-700'
            : 'border-slate-300 bg-white text-slate-700'
      }`}
    >
      <span>{dayLabel(day)}</span>
      <DownloadBadge status={status} compact />
    </div>
  );
}

/** Tira de días de la semana: soltar un bloque en un día lo manda a pendiente de ese día. */
export function DayStrip({
  days,
  currentDay,
  statusByDay,
}: {
  days: Ymd[];
  currentDay: Ymd;
  /** Etiqueta informativa "Descargado …" por día (opcional). */
  statusByDay?: Map<Ymd, DownloadStatus | null>;
}) {
  return (
    <div data-testid="day-strip" className="space-y-1.5">
      <div className="text-[11px] font-semibold text-slate-500">
        Suelta aquí para mandar a pendiente de otro día:
      </div>
      <div className="flex flex-wrap gap-1.5">
        {days.map((d) => (
          <DayDropZone key={d} day={d} status={statusByDay?.get(d) ?? null} current={d === currentDay} />
        ))}
      </div>
    </div>
  );
}

/** Camión destino en el menú "Mover a…" ("MIÉ 2 · Camión 1"). */
export interface MenuTruck {
  truckId: string;
  label: string;
}

/**
 * Menú "Mover a…" (alternativa accesible al arrastre): pendiente de un día abierto, un camión de
 * un día abierto (misma ruta) o quitar. La cantidad se elige después en el selector de piezas.
 */
export function MoveToMenu({
  partCode,
  days,
  trucks,
  allowRemove = true,
  onPick,
}: {
  partCode: string;
  days: MenuDay[];
  trucks: MenuTruck[];
  /** false para lo que ya está en "No se embarca". */
  allowRemove?: boolean;
  onPick: (target: MoveTarget) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (target: MoveTarget) => {
    setOpen(false);
    onPick(target);
  };
  const item = 'block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100';
  const heading = 'px-3 pb-0.5 pt-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400';

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label={`Mover ${partCode} a…`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold text-slate-500 hover:bg-white hover:text-slate-800"
      >
        <ArrowRightLeft className="h-3 w-3" />
        Mover a…
      </button>
      {open && (
        <div
          role="menu"
          aria-label={`Mover ${partCode} a`}
          className="absolute right-0 z-20 mt-1 max-h-80 min-w-[12rem] overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {days.length > 0 && (
            <div role="presentation" className={heading}>
              Pendiente de
            </div>
          )}
          {days.map((d) => (
            <button
              key={d.day}
              type="button"
              role="menuitem"
              onClick={() => pick({ kind: 'pending', day: d.day })}
              className={`${item} font-medium text-slate-800`}
            >
              {d.label}
            </button>
          ))}
          {trucks.length > 0 && (
            <div role="presentation" className={`${heading} border-t border-slate-100`}>
              Camiones
            </div>
          )}
          {trucks.map((t) => (
            <button
              key={t.truckId}
              type="button"
              role="menuitem"
              onClick={() => pick({ kind: 'truck', truckId: t.truckId })}
              className={`${item} font-medium text-slate-800`}
            >
              {t.label}
            </button>
          ))}
          {allowRemove && (
            <button
              type="button"
              role="menuitem"
              onClick={() => pick({ kind: 'removed' })}
              className={`${item} border-t border-slate-100 font-semibold text-red-700`}
            >
              Quitar (no se embarca)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

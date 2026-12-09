import { useDroppable } from '@dnd-kit/core';
import { Ban } from 'lucide-react';
import { palletsFor, type PendingPiecesPart } from '@domain/weekly/WeeklyPlanModel';
import { type MoveSource, type MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import type { MenuDay, MenuTruck } from './DayStrip';
import { WeeklyChip } from './WeeklyTruckCard';
import { chipText } from './weekLabels';

function RemovedZone({ id }: { id: string }) {
  const target: MoveTarget = { kind: 'removed' };
  const { setNodeRef, isOver } = useDroppable({ id, data: { target } });
  return (
    <div
      ref={setNodeRef}
      className={`flex items-center gap-1.5 rounded-lg border-2 border-dashed px-3 py-1.5 text-[11px] font-semibold transition ${
        isOver ? 'border-red-500 bg-red-50 text-red-800' : 'border-slate-300 text-slate-500'
      }`}
    >
      <Ban className="h-3.5 w-3.5" />
      Quitar (no se embarca)
    </div>
  );
}

/** Pendiente del día y ruta: chips rojos arrastrables + zona para quitar. */
export function PendingTray({
  day,
  routeKey,
  parts,
  editable,
  menuDays,
  menuTrucks,
  onMove,
  onPassToToday,
}: {
  day: Ymd;
  routeKey: string;
  parts: PendingPiecesPart[];
  editable: boolean;
  menuDays: MenuDay[];
  menuTrucks: MenuTruck[];
  onMove: (src: MoveSource, dst: MoveTarget) => void;
  /** "Pasar a hoy" en cada chip (vista Mañana / detalle de un día que no es hoy). */
  onPassToToday?: (src: MoveSource) => void;
}) {
  const target: MoveTarget = { kind: 'pending', day };
  const { setNodeRef, isOver } = useDroppable({
    id: `pending:${day}:${routeKey}`,
    data: { target },
    disabled: !editable,
  });
  const total = parts.reduce((s, p) => s + palletsFor(p.partCode, p.gmDestination, p.pieces), 0);

  return (
    <div data-testid={`pending-tray-${routeKey}`} className="flex flex-wrap items-stretch gap-2">
      <div
        ref={setNodeRef}
        className={`min-w-[14rem] flex-1 rounded-xl border-2 border-dashed p-3 transition ${
          isOver ? 'border-blue-500 bg-blue-50/40' : 'border-slate-300 bg-white'
        }`}
      >
        <h4
          className={`text-xs font-bold ${total > 0 ? 'text-red-700' : 'text-slate-700'}`}
        >{`Pendiente (${total} tar)`}</h4>
        {parts.length === 0 ? (
          <p className="mt-1.5 text-[11px] text-slate-500">Sin pendiente.</p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {parts.map((p) => {
              const pallets = palletsFor(p.partCode, p.gmDestination, p.pieces);
              const source: MoveSource = {
                kind: 'pending',
                day,
                partCode: p.partCode,
                gmDestination: p.gmDestination,
                pallets,
              };
              return (
                <WeeklyChip
                  key={`${p.partCode}|${p.gmDestination}`}
                  dragId={`pending:${day}:${p.partCode}:${p.gmDestination}`}
                  source={source}
                  partCode={p.partCode}
                  text={chipText(p.partCode, pallets, p.pieces)}
                  title={p.gmDestination}
                  tone="red"
                  editable={editable}
                  menuDays={menuDays}
                  menuTrucks={menuTrucks}
                  onMove={onMove}
                  onPassToToday={onPassToToday && (() => onPassToToday(source))}
                  testId="pending-chip"
                />
              );
            })}
          </div>
        )}
      </div>
      {/* Zona hermana (no anidada) para que la colisión de dnd-kit no la confunda con la bandeja. */}
      {editable && <RemovedZone id={`removed:${day}:${routeKey}`} />}
    </div>
  );
}

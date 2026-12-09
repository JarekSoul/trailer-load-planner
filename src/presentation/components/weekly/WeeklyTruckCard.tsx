import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { CalendarCheck, Trash2 } from 'lucide-react';
import type { TrailerType } from '@domain/entities';
import { isLooseLoad } from '@domain/shipping/GmShippingRules';
import { palletsByDestination, truckOccupancy, truckPallets, type WeeklyTruck } from '@domain/weekly/WeeklyPlanModel';
import { type MoveSource, type MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import { ConfirmDialog } from './ConfirmDialog';
import { MoveToMenu, type MenuDay, type MenuTruck } from './DayStrip';
import { ALREADY_SENT, chipText, looseNoFillText, palletsSentText, shortGmName } from './weekLabels';

const EPS = 1e-9;
const NO_ADVANCE_CONFIRM =
  'Este destino no se puede adelantar. ¿Agregar tarimas extra de todos modos?';

const TONES = {
  red: 'border-red-200 bg-red-50 text-red-800',
  blue: 'border-blue-200 bg-blue-50 text-blue-800',
  slate: 'border-slate-200 bg-slate-50 text-slate-800',
  /** "No se embarca" (quitado). */
  gray: 'border-slate-300 bg-slate-100 text-slate-500',
} as const;

/**
 * Chip arrastrable de un bloque completo (línea de camión o pendiente) con menú "Mover a…".
 * El menú no ofrece el día del propio pendiente ni el propio camión de la línea; a lo quitado
 * no le ofrece "Quitar".
 */
export function WeeklyChip({
  dragId,
  source,
  partCode,
  text,
  title,
  tone,
  pinned = false,
  editable,
  menuDays,
  menuTrucks,
  onMove,
  onPassToToday,
  shipped = false,
  testId,
}: {
  dragId: string;
  source: MoveSource;
  partCode: string;
  text: string;
  title?: string;
  tone: keyof typeof TONES;
  pinned?: boolean;
  editable: boolean;
  menuDays: MenuDay[];
  menuTrucks: MenuTruck[];
  /** El usuario eligió destino en "Mover a…" (la cantidad se pide después). */
  onMove: (src: MoveSource, dst: MoveTarget) => void;
  /** Acción rápida "Pasar a hoy" (solo en días que no son hoy y con hoy abierto). */
  onPassToToday?: () => void;
  /** Carga de un día anterior a hoy: palomita "Ya enviada" (solo informativo). */
  shipped?: boolean;
  testId: string;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: dragId,
    data: { source },
    disabled: !editable,
  });
  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <span
      ref={setNodeRef}
      style={style}
      data-testid={testId}
      title={title}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium shadow-sm ${TONES[tone]} ${
        isDragging ? 'relative z-30 opacity-60' : ''
      }`}
    >
      <span
        {...(editable ? { ...attributes, ...listeners } : {})}
        className={editable ? 'cursor-grab active:cursor-grabbing' : ''}
      >
        {text}
      </span>
      {shipped && (
        <span title="Ya enviada (día anterior a hoy)" aria-label="Ya enviada" className="font-bold text-emerald-600">
          ✓
        </span>
      )}
      {pinned && (
        <span title="Fijada" aria-label="Fijada">
          📌
        </span>
      )}
      {editable && onPassToToday && (
        <button
          type="button"
          aria-label={`Pasar ${partCode} a hoy`}
          title="Pasar a hoy"
          onClick={onPassToToday}
          className="inline-flex items-center gap-0.5 rounded border border-blue-200 bg-white px-1 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-50"
        >
          <CalendarCheck className="h-3 w-3" />
          Pasar a hoy
        </button>
      )}
      {editable && (
        <MoveToMenu
          partCode={partCode}
          days={source.kind === 'pending' ? menuDays.filter((d) => d.day !== source.day) : menuDays}
          trucks={source.kind === 'line' ? menuTrucks.filter((t) => t.truckId !== source.truckId) : menuTrucks}
          allowRemove={source.kind !== 'removed'}
          onPick={(dst) => onMove(source, dst)}
        />
      )}
    </span>
  );
}

function OccupancyBar({ occ }: { occ: number }) {
  const pct = Math.round(occ * 100);
  // Regla de color global: verde = 100 %, rojo = sobrecupo.
  const fill = occ > 1 + EPS ? 'bg-red-500' : occ >= 1 - EPS ? 'bg-emerald-500' : 'bg-slate-400';
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full ${fill}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span
        className={`text-xs font-bold tabular-nums ${occ > 1 + EPS ? 'text-red-700' : 'text-slate-700'}`}
      >{`${pct} %`}</span>
    </div>
  );
}

/**
 * Carga suelta (Springhill / Factory Zero): el camión no tiene capacidad. En lugar de barra / %
 * se cuenta "N pallets enviados" (suma de los destinos del camión) con su desglose por destino.
 */
export function PalletsSent({ truck }: { truck: WeeklyTruck }) {
  const byDest = palletsByDestination(truck.lines);
  return (
    <div data-testid="pallets-sent" className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="text-sm font-bold tabular-nums text-slate-800">{palletsSentText(truckPallets(truck))}</span>
      {byDest.length > 0 && (
        <span className="text-[11px] text-slate-500">
          {byDest.map((d) => `${shortGmName(d.gmDestination)} ${d.pallets}`).join(' · ')}
        </span>
      )}
    </div>
  );
}

export function WeeklyTruckCard({
  truck,
  name,
  trailerTypes,
  editable,
  menuDays,
  menuTrucks,
  onFill,
  onRemove,
  onTrailerType,
  onMove,
  onPassToToday,
  shipped = false,
}: {
  truck: WeeklyTruck;
  /** "Camión 1 San Luis Potosí" */
  name: string;
  trailerTypes: TrailerType[];
  editable: boolean;
  menuDays: MenuDay[];
  menuTrucks: MenuTruck[];
  onFill: (target: 1 | 0.5) => void;
  onRemove: () => void;
  onTrailerType: (trailerTypeId: string) => void;
  onMove: (src: MoveSource, dst: MoveTarget) => void;
  /** "Pasar a hoy" en cada línea (vista Mañana / detalle de un día que no es hoy). */
  onPassToToday?: (src: MoveSource) => void;
  /** Camión de un día anterior a hoy: "✓ Ya enviada" (solo informativo, todo sigue editable). */
  shipped?: boolean;
}) {
  const target: MoveTarget = { kind: 'truck', truckId: truck.id };
  const { setNodeRef, isOver } = useDroppable({
    id: `truck:${truck.id}`,
    data: { target },
    disabled: !editable,
  });
  const loose = isLooseLoad(truck);
  const occ = truckOccupancy(truck);
  const knownType = trailerTypes.some((t) => t.id === truck.trailerTypeId);
  const btn =
    'rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100';

  return (
    <section
      ref={setNodeRef}
      aria-label={name}
      className={`flex flex-col gap-2.5 rounded-2xl border-2 bg-white p-3 shadow-sm transition ${
        isOver
          ? 'border-blue-500 ring-2 ring-blue-200'
          : occ > 1 + EPS
            ? 'border-red-400 bg-red-50/20'
            : 'border-slate-200'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-900">{name}</h4>
        {shipped && truck.lines.length > 0 && (
          <span
            data-testid="already-sent"
            className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700"
          >
            {ALREADY_SENT}
          </span>
        )}
        {occ > 1 + EPS && (
          <span className="rounded-md border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
            Sobrecupo
          </span>
        )}
        {!loose && (
          <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
            {`${truckPallets(truck)} tarimas`}
          </span>
        )}
      </div>

      {loose ? <PalletsSent truck={truck} /> : <OccupancyBar occ={occ} />}

      <div className="flex min-h-[1.75rem] flex-wrap gap-1.5">
        {truck.lines.length === 0 ? (
          <span className="text-[11px] text-slate-400">
            {editable ? 'Vacío: arrastra tarimas aquí' : 'Vacío'}
          </span>
        ) : (
          truck.lines.map((l) => {
            const source: MoveSource = { kind: 'line', truckId: truck.id, lineId: l.id, pallets: l.pallets };
            return (
              <WeeklyChip
                key={l.id}
                dragId={`line:${l.id}`}
                source={source}
                partCode={l.partCode}
                text={chipText(l.partCode, l.pallets, l.pieces)}
                title={`${l.gmDestination}${l.extra ? ' · extra' : ''}`}
                tone={l.extra ? 'blue' : 'slate'}
                pinned={l.pinned}
                editable={editable}
                menuDays={menuDays}
                menuTrucks={menuTrucks}
                onMove={onMove}
                onPassToToday={onPassToToday && (() => onPassToToday(source))}
                shipped={shipped}
                testId="line-chip"
              />
            );
          })
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
        <label className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
          <span>Tipo de remolque</span>
          <select
            value={truck.trailerTypeId}
            disabled={!editable}
            onChange={(e) => onTrailerType(e.target.value)}
            className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-800 disabled:bg-slate-50"
          >
            {!knownType && <option value={truck.trailerTypeId}>{truck.trailerTypeId}</option>}
            {trailerTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        {editable && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {loose ? (
              <span title={looseNoFillText(truck.routeKey)} className="text-[11px] font-medium text-slate-500">
                No se llena (carga suelta)
              </span>
            ) : (
              <>
                <button type="button" onClick={() => onFill(1)} className={btn}>
                  Llenar
                </button>
                <button type="button" onClick={() => onFill(0.5)} className={btn}>
                  Llenar a la mitad
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onRemove}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Quitar camión
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Diálogo para agregar extra en rutas que no se pueden adelantar (Llenar). */
export function ConfirmExtraDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      messages={[NO_ADVANCE_CONFIRM]}
      confirmLabel="Agregar extra"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

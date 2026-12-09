import { palletsFor, type DemandItem } from '@domain/weekly/WeeklyPlanModel';
import { type MoveSource, type MoveTarget, type OtherDayLoaded, type OtherDayPending } from '@domain/weekly/WeeklyPlanMoves';
import type { MenuDay, MenuTruck } from './DayStrip';
import { WeeklyChip } from './WeeklyTruckCard';
import { ALREADY_SENT, chipText, dayLabel, isPastDay, routeLabel } from './weekLabels';

/**
 * "No se embarca": lo quitado, por día de entrega original, ruta, parte y destino (en gris).
 * Se arrastra a un camión del día o se usa "Mover a…" para regresarlo.
 */
function RemovedGroup({
  removed,
  editable,
  menuDays,
  menuTrucksFor,
  onMove,
}: {
  removed: DemandItem[];
  editable: boolean;
  menuDays: MenuDay[];
  menuTrucksFor: (routeKey: string) => MenuTruck[];
  onMove: (src: MoveSource, dst: MoveTarget) => void;
}) {
  const dueDays = Array.from(new Set(removed.map((r) => r.dueDay)));
  return (
    <div
      data-testid="removed-group"
      className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-slate-100/70 p-2"
    >
      <div className="flex items-center gap-1.5">
        <h5 className="text-[11px] font-bold text-slate-600">No se embarca</h5>
        <span className="rounded bg-slate-200 px-1 py-0.5 text-[10px] font-semibold text-slate-500">
          Quitado
        </span>
      </div>
      {dueDays.map((dueDay) => {
        const ofDay = removed.filter((r) => r.dueDay === dueDay);
        const routes = Array.from(new Set(ofDay.map((r) => r.routeKey)));
        return (
          <div key={dueDay} data-testid={`removed-day-${dueDay}`} className="space-y-1">
            <div className="text-[10px] font-semibold text-slate-500">{`Entrega ${dayLabel(dueDay)}`}</div>
            {routes.map((routeKey) => (
              <div key={routeKey} className="space-y-1">
                <div className="text-[10px] text-slate-400">{routeLabel(routeKey)}</div>
                <div className="flex flex-wrap gap-1.5">
                  {ofDay
                    .filter((r) => r.routeKey === routeKey)
                    .map((r) => {
                      const pallets = palletsFor(r.partCode, r.gmDestination, r.pieces);
                      return (
                        <WeeklyChip
                          key={`${r.partCode}|${r.gmDestination}`}
                          dragId={`quitado:${dueDay}:${r.partCode}:${r.gmDestination}`}
                          source={{
                            kind: 'removed',
                            dueDay,
                            partCode: r.partCode,
                            gmDestination: r.gmDestination,
                            pallets,
                          }}
                          partCode={r.partCode}
                          text={`${chipText(r.partCode, pallets, r.pieces)} · ${r.gmDestination}`}
                          title={`Quitado · entrega ${dayLabel(dueDay)} · ${r.gmDestination}`}
                          tone="gray"
                          editable={editable}
                          menuDays={menuDays}
                          menuTrucks={menuTrucksFor(routeKey)}
                          onMove={onMove}
                          testId="removed-chip"
                        />
                      );
                    })}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * "Demanda de otros días": pendiente de los demás días para las rutas del día visto, lo que
 * ya va en camiones de los otros días abiertos ("En camión 1 San Luis Potosí") y arriba lo
 * quitado ("No se embarca"). Sus chips se arrastran directo a un camión, al pendiente o a
 * "Quitar" de este día (o se usa "Mover a…"); siempre se elige la cantidad.
 */
export function OtherDaysPanel({
  groups,
  loaded = [],
  removed = [],
  editable,
  today,
  menuDays,
  menuTrucksFor,
  onMove,
}: {
  groups: OtherDayPending[];
  /** Camiones con carga de los otros días abiertos (ver otherDaysLoaded). */
  loaded?: OtherDayLoaded[];
  /** Lo quitado de las rutas del día (ver removedDemand). */
  removed?: DemandItem[];
  editable: boolean;
  /** Hoy del planeador: la carga en camiones de días anteriores lleva "✓ Ya enviada". */
  today?: string;
  menuDays: MenuDay[];
  menuTrucksFor: (routeKey: string) => MenuTruck[];
  onMove: (src: MoveSource, dst: MoveTarget) => void;
}) {
  const days = Array.from(new Set([...groups.map((g) => g.day), ...loaded.map((g) => g.day)])).sort();
  return (
    <aside
      data-testid="other-days-panel"
      aria-label="Demanda de otros días"
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
    >
      <div>
        <h4 className="text-xs font-bold text-slate-800">Demanda de otros días</h4>
        <p className="text-[11px] text-slate-500">
          Arrastra a un camión de este día para traerla.
        </p>
      </div>
      {removed.length > 0 && (
        <RemovedGroup
          removed={removed}
          editable={editable}
          menuDays={menuDays}
          menuTrucksFor={menuTrucksFor}
          onMove={onMove}
        />
      )}
      {days.length === 0 ? (
        <p className="text-[11px] text-slate-500">Sin pendiente ni carga en otros días.</p>
      ) : (
        days.map((day) => {
          const pendingOfDay = groups.filter((g) => g.day === day);
          const loadedOfDay = loaded.filter((g) => g.day === day);
          const routes = Array.from(
            new Set([...pendingOfDay.map((g) => g.routeKey), ...loadedOfDay.map((g) => g.routeKey)]),
          );
          return (
            <div key={day} data-testid={`other-day-${day}`} className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-700">{dayLabel(day)}</div>
              {routes.map((routeKey) => {
                const pending = pendingOfDay.find((g) => g.routeKey === routeKey)?.parts ?? [];
                const trucks = loadedOfDay.find((g) => g.routeKey === routeKey)?.trucks ?? [];
                const name = routeLabel(routeKey);
                return (
                  <div key={routeKey} className="space-y-1">
                    <div className="text-[10px] font-semibold text-slate-500">{name}</div>
                    {pending.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {pending.map((p) => {
                          const pallets = palletsFor(p.partCode, p.gmDestination, p.pieces);
                          return (
                            <WeeklyChip
                              key={`${p.partCode}|${p.gmDestination}`}
                              dragId={`other:${day}:${p.partCode}:${p.gmDestination}`}
                              source={{
                                kind: 'pending',
                                day,
                                partCode: p.partCode,
                                gmDestination: p.gmDestination,
                                pallets,
                              }}
                              partCode={p.partCode}
                              text={`${chipText(p.partCode, pallets, p.pieces)} · ${p.gmDestination}`}
                              title={`Pendiente ${dayLabel(day)} · ${p.gmDestination}`}
                              tone="red"
                              editable={editable}
                              menuDays={menuDays}
                              menuTrucks={menuTrucksFor(routeKey)}
                              onMove={onMove}
                              testId="other-day-chip"
                            />
                          );
                        })}
                      </div>
                    )}
                    {trucks.map((t) => (
                      <div
                        key={t.truckId}
                        data-testid={`other-truck-${t.truckId}`}
                        className="space-y-1 rounded-md border border-slate-200 bg-white/70 p-1.5"
                      >
                        <div className="flex flex-wrap items-center gap-1 text-[10px] font-medium text-slate-500">
                          <span>{`En camión ${t.index} ${name}`}</span>
                          {today && isPastDay(day, today) && (
                            <span className="rounded border border-emerald-200 bg-emerald-50 px-1 font-semibold text-emerald-700">
                              {ALREADY_SENT}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {t.lines.map((l) => (
                            <WeeklyChip
                              key={l.id}
                              dragId={`other-line:${l.id}`}
                              source={{ kind: 'line', truckId: t.truckId, lineId: l.id, pallets: l.pallets }}
                              partCode={l.partCode}
                              text={`${chipText(l.partCode, l.pallets, l.pieces)} · ${l.gmDestination}`}
                              title={`En camión ${t.index} ${name} · ${dayLabel(day)}${l.extra ? ' · extra' : ''}`}
                              tone={l.extra ? 'blue' : 'slate'}
                              pinned={l.pinned}
                              editable={editable}
                              menuDays={menuDays}
                              menuTrucks={menuTrucksFor(routeKey)}
                              onMove={onMove}
                              shipped={!!today && isPastDay(day, today)}
                              testId="other-line-chip"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          );
        })
      )}
    </aside>
  );
}

import { useMemo, useState } from 'react';
import { DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import {
  addPieceToTruck,
  addTruck,
  canAdvanceTo,
  fillTruckWithPart as fillTruckWithPartPure,
  gmDestinationsForRoute,
  isLooseLoad,
  loadGmCodeList,
  loadGmLabelSpecs,
  moveWarnings,
  normPart,
  otherDaysLoaded,
  otherDaysPending,
  pendingPartsFor,
  quantityOptions,
  removedDemand,
  routeCatalogParts,
  routeDayStatus,
  routePartChoices,
  rulePiecesPerPallet,
  sourceBlock,
  truckOccupancy,
  truckPallets,
  weeklyDayToOrders,
  type DemandItem,
  type DownloadedDay,
  type MoveSource,
  type MoveTarget,
  type WeeklyPlan,
  type Ymd,
} from '@infrastructure/index';
import { useCatalogStore } from '../../stores/useCatalogStore';
import { dayDownloadStatus, useWeeklyPlanStore } from '../../stores/useWeeklyPlanStore';
import { AddPieceDialog, type AddPieceTruckOption } from './AddPieceDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { DayStrip, type MenuDay, type MenuTruck } from './DayStrip';
import { DownloadBadge } from './DownloadBadge';
import { FillPartDialog } from './FillPartDialog';
import { OtherDaysPanel } from './OtherDaysPanel';
import { PassToTodayDialog, type PassToTodayOption } from './PassToTodayDialog';
import { PendingTray } from './PendingTray';
import { QuantityDialog } from './QuantityDialog';
import { TruckCountStepper } from './TruckCountStepper';
import { ConfirmExtraDialog, WeeklyTruckCard } from './WeeklyTruckCard';
import { DownloadDayButton } from './WeekGrid';
import {
  ADVANCE_CONFIRM,
  dayLabel,
  isFedexRoute,
  isPastDay,
  overCapacityAddConfirm,
  overCapacityConfirm,
  palletsSentText,
  ruleForRoute,
  routeLabel,
} from './weekLabels';

interface DayDetailProps {
  day: Ymd;
  plan: WeeklyPlan;
  items: DemandItem[];
  routes: string[];
  /**
   * Días con Plan del Día GM descargado: solo la etiqueta informativa "Descargado …". Ningún día
   * se bloquea (Ronda 4c): pasados, hoy y descargados se editan igual.
   */
  downloaded?: Map<Ymd, DownloadedDay>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  /** Descarga (o vuelve a descargar) el Plan del Día GM de este día = documentos de este día. */
  onDownload?: () => void;
  /** Día de la vista Hoy: en otros días cada chip ofrece "Pasar a hoy". */
  todayDay?: Ymd;
}

const EPS = 1e-9;
const fmt = (n: number) => n.toLocaleString('es-MX');


/** "Agregar camión hoy y cargar": el camión se crea al mover (un solo paso de deshacer). */
interface NewTruck {
  day: Ymd;
  routeKey: string;
}

/**
 * Paso en curso de un movimiento: elegir a dónde va hoy ("Pasar a hoy"), elegir cantidad o
 * confirmar avisos. Con `newTruck`, `dst` es el camión de una simulación.
 */
type MoveFlow =
  | { step: 'dest'; src: MoveSource; routeKey: string; partCode: string }
  | {
      step: 'qty';
      src: MoveSource;
      dst: MoveTarget;
      partCode: string;
      destLabel: string;
      options: { half?: number; full?: number; all: number };
      /** Carga suelta: también se elige en tarimas. */
      piecesPerPallet?: number;
      newTruck?: NewTruck;
    }
  | {
      step: 'confirm';
      src: MoveSource;
      dst: MoveTarget;
      advance: boolean;
      overCapacityPct: number | null;
      newTruck?: NewTruck;
    };

/** Piezas por tarima para elegir en tarimas: solo destinos de carga suelta (Springhill / Factory Zero). */
function loosePiecesPerPallet(partCode: string, gmDestination: string): number | undefined {
  return isLooseLoad(gmDestination) ? rulePiecesPerPallet(partCode, gmDestination) : undefined;
}

const NEW_TRUCK_KEY = 'nuevo';
const PENDING_KEY = 'pendiente';

/** Llenar con una pieza: elegir la pieza o confirmar el adelanto de un destino sin adelanto. */
type FillFlow =
  | { step: 'pick'; truckId: string; routeKey: string; name: string; target: 1 | 0.5 }
  | {
      step: 'confirm';
      truckId: string;
      target: 1 | 0.5;
      partCode: string;
      gmDestination: string;
      pieces?: number;
    };

/** "+ Agregar pieza": elegir pieza y cantidad, o confirmar el sobrecupo. */
type AddFlow =
  | { step: 'pick'; routeKey: string }
  | { step: 'confirm'; routeKey: string; truckId: string | null; partCode: string; gmDestination: string; pieces: number; pct: number };

/** Destinos GM de la ruta: los de las reglas; si no hay, los que aparecen en demanda o camiones. */
function routeDestinations(plan: WeeklyPlan, items: DemandItem[], routeKey: string): string[] {
  const known = gmDestinationsForRoute(routeKey);
  if (known.length > 0) return known;
  const dests = new Set<string>();
  items.forEach((it) => it.routeKey === routeKey && dests.add(it.gmDestination));
  plan.trucks.forEach((t) => t.routeKey === routeKey && t.lines.forEach((l) => dests.add(l.gmDestination)));
  return Array.from(dests).sort();
}

/** ¿La ruta tiene algún destino (demandado o cargado) que no se puede adelantar? */
function routeBlocksAdvance(plan: WeeklyPlan, items: DemandItem[], routeKey: string): boolean {
  if (ruleForRoute(routeKey)?.canAdvance === false) return true;
  const dests = new Set<string>();
  items.forEach((it) => it.routeKey === routeKey && dests.add(it.gmDestination));
  plan.trucks.forEach(
    (t) => t.routeKey === routeKey && t.lines.forEach((l) => dests.add(l.gmDestination)),
  );
  return Array.from(dests).some((d) => !canAdvanceTo(d));
}

export function DayDetail({
  day,
  plan,
  items,
  routes,
  downloaded,
  onNotify,
  onDownload,
  todayDay,
}: DayDetailProps) {
  const trailerTypes = useCatalogStore((s) => s.trailerTypes);
  const catalogParts = useCatalogStore((s) => s.parts);
  const { move, addTruckAndMove, fillTruck, fillTruckWithPart, setTruckCount, setTrailerType, removeTruck } =
    useWeeklyPlanStore.getState();
  const [confirm, setConfirm] = useState<{ truckId: string; target: 1 | 0.5 } | null>(null);
  const [fill, setFill] = useState<FillFlow | null>(null);
  const [flow, setFlow] = useState<MoveFlow | null>(null);
  const [add, setAdd] = useState<AddFlow | null>(null);
  /** Hoy real del planeador: lo de días anteriores se marca "✓ Ya enviada" (solo informativo). */
  const today = useWeeklyPlanStore((s) => s.today);
  const shipped = isPastDay(day, today);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const label = dayLabel(day);
  /** Hoy, si se puede pasar carga ahí desde este día (otro día de la misma semana). */
  const passDay = todayDay && todayDay !== day && plan.days.includes(todayDay) ? todayDay : null;
  /** Etiqueta informativa "Descargado …" de cada día (nunca bloquea). */
  const statusByDay = useMemo(() => {
    const st = { plan, downloaded: downloaded ?? new Map<Ymd, DownloadedDay>() };
    return new Map(plan.days.map((d) => [d, dayDownloadStatus(st, d)]));
  }, [plan, downloaded]);
  const dayStatus = statusByDay.get(day) ?? null;

  /** Días (pendiente destino en "Mover a…"); el chip quita el día de su propio pendiente. */
  const menuDays: MenuDay[] = useMemo(() => plan.days.map((d) => ({ day: d, label: dayLabel(d) })), [plan.days]);

  /** Camiones de la ruta en todos los días ("MIÉ 2 · Camión 1"). */
  const menuTrucksFor = (routeKey: string): MenuTruck[] =>
    plan.days
      .flatMap((d) =>
        plan.trucks
          .filter((t) => t.day === d && t.routeKey === routeKey)
          .map((t, i) => ({ truckId: t.id, label: `${dayLabel(d)} · Camión ${i + 1}` })),
      );

  /** Nombre del destino para el selector de cantidad. */
  const targetLabel = (dst: MoveTarget): string => {
    if (dst.kind === 'removed') return 'Quitar (no se embarca)';
    if (dst.kind === 'pending') return `Pendiente ${dayLabel(dst.day)}`;
    const t = plan.trucks.find((x) => x.id === dst.truckId);
    return t ? (menuTrucksFor(t.routeKey).find((m) => m.truckId === t.id)?.label ?? 'Camión') : 'Camión';
  };

  // Si se rechaza, el store ya deja lastMessage (la página lo avisa): aquí solo el retraso.
  const doMove = (
    src: MoveSource,
    dst: MoveTarget,
    opts?: { allowAdvance?: boolean; allowOverCapacity?: boolean },
    newTruck?: NewTruck,
  ) => {
    const r = newTruck ? addTruckAndMove(newTruck.day, newTruck.routeKey, src, opts) : move(src, dst, opts);
    if (r.ok && r.late) onNotify('info', 'Se marcó como retraso');
    return r;
  };

  /** Plan con el camión nuevo simulado (para opciones de cantidad y avisos) y su destino. */
  const simulateNewTruck = (newTruck: NewTruck) => {
    const st = useWeeklyPlanStore.getState();
    const sim = addTruck(st.plan, st.items, newTruck.day, newTruck.routeKey, 'SIMULADO');
    return { plan: sim.plan, dst: { kind: 'truck', truckId: sim.truckId } as MoveTarget };
  };

  /** Mueve, o pide confirmar si es adelanto de un destino sin adelanto o deja el camión en sobrecupo. */
  const attemptMove = (src: MoveSource, dst: MoveTarget, newTruck?: NewTruck) => {
    const st = useWeeklyPlanStore.getState();
    const sim = newTruck ? simulateNewTruck(newTruck) : { plan: st.plan, dst };
    const w = moveWarnings(sim.plan, st.items, src, sim.dst);
    if (w.ok && (w.advance || w.overCapacityPct !== null)) {
      setFlow({ step: 'confirm', src, dst: sim.dst, advance: w.advance, overCapacityPct: w.overCapacityPct, newTruck });
      return;
    }
    doMove(src, sim.dst, undefined, newTruck);
  };

  /** Abre el selector de cantidad (medio camión / completo / todas / piezas). */
  const askQuantity = (src: MoveSource, dst: MoveTarget) => {
    if (src.kind === 'line' && dst.kind === 'truck' && dst.truckId === src.truckId) return;
    if (src.kind === 'pending' && dst.kind === 'pending' && dst.day === src.day) return;
    const st = useWeeklyPlanStore.getState();
    const block = sourceBlock(st.plan, st.items, src);
    if (!block || block.pieces <= 0) return;
    const options =
      dst.kind === 'truck'
        ? quantityOptions(st.plan, dst.truckId, block.partCode, block.gmDestination, block.pieces)
        : { all: block.pieces };
    setFlow({
      step: 'qty',
      src,
      dst,
      partCode: block.partCode,
      destLabel: targetLabel(dst),
      options,
      piecesPerPallet: loosePiecesPerPallet(block.partCode, block.gmDestination),
    });
  };

  /** Selector de cantidad hacia un camión nuevo de hoy (opciones contra el camión simulado). */
  const askQuantityNewTruck = (src: MoveSource, newTruck: NewTruck) => {
    const st = useWeeklyPlanStore.getState();
    const block = sourceBlock(st.plan, st.items, src);
    if (!block || block.pieces <= 0) return;
    const sim = simulateNewTruck(newTruck);
    const truckId = sim.dst.kind === 'truck' ? sim.dst.truckId : '';
    setFlow({
      step: 'qty',
      src,
      dst: sim.dst,
      partCode: block.partCode,
      destLabel: `${dayLabel(newTruck.day)} · Camión nuevo`,
      options: quantityOptions(sim.plan, truckId, block.partCode, block.gmDestination, block.pieces),
      piecesPerPallet: loosePiecesPerPallet(block.partCode, block.gmDestination),
      newTruck,
    });
  };

  /** "Pasar a hoy": primero a dónde (camión de hoy, pendiente de hoy o camión nuevo). */
  const passToToday = (src: MoveSource, routeKey: string) => {
    const st = useWeeklyPlanStore.getState();
    const block = sourceBlock(st.plan, st.items, src);
    if (!block || block.pieces <= 0) return;
    setFlow({ step: 'dest', src, routeKey, partCode: block.partCode });
  };

  /** Destinos de "Pasar a hoy" para la ruta. */
  const passOptions = (routeKey: string): PassToTodayOption[] => {
    if (!passDay) return [];
    const name = routeLabel(routeKey);
    const trucks = plan.trucks.filter((t) => t.day === passDay && t.routeKey === routeKey);
    return [
      ...trucks.map((t, i) => ({
        key: t.id,
        label: `Camión ${i + 1} ${name} (${
          isLooseLoad(t) ? palletsSentText(truckPallets(t)) : `${Math.round(truckOccupancy(t) * 100)} %`
        })`,
      })),
      { key: PENDING_KEY, label: 'Pendiente de hoy' },
      ...(trucks.length === 0
        ? [{ key: NEW_TRUCK_KEY, label: 'Agregar camión hoy y cargar', addsTruck: true }]
        : []),
    ];
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const src = active.data.current?.source as MoveSource | undefined;
    const dst = over?.data.current?.target as MoveTarget | undefined;
    if (!src || !dst) return;
    // En un camión se elige cuánto; a pendiente de un día o a quitar va el bloque completo,
    // salvo una línea de camión (p. ej. del panel de otros días), que siempre pregunta cuánto.
    if (dst.kind === 'truck' || src.kind === 'line') {
      askQuantity(src, dst);
      return;
    }
    if (src.kind === 'pending' && dst.kind === 'pending' && dst.day === src.day) return;
    attemptMove(src, dst);
  };

  /** Llenar con la pieza elegida; si tendría que adelantar un destino sin adelanto, pregunta antes. */
  const fillWithPart = (truckId: string, target: 1 | 0.5, partCode: string, gmDestination: string, pieces?: number) => {
    const st = useWeeklyPlanStore.getState();
    const dry = fillTruckWithPartPure(st.plan, st.items, truckId, target, partCode, gmDestination, { pieces });
    if (dry.blockedAdvance) {
      setFill({ step: 'confirm', truckId, target, partCode, gmDestination, pieces });
      return;
    }
    setFill(null);
    fillTruckWithPart(truckId, target, partCode, gmDestination, { pieces });
  };

  /**
   * Piezas destacadas de la ruta, todas las piezas para el buscador (lista de códigos GM +
   * partes de la app + hoja Etiquetas + EDI) y destinos GM de la ruta. Se leen al abrir un diálogo.
   */
  const partPickerData = (routeKey: string, forDay: Ymd) => {
    const specs = loadGmLabelSpecs();
    const codes = loadGmCodeList();
    const catalog = routeCatalogParts(routeKey, specs, codes);
    const searchParts = Array.from(
      new Set(
        [
          ...codes.map((c) => c.partCode),
          ...catalogParts.map((p) => p.code),
          ...specs.map((s) => s.partCode),
          ...items.map((it) => it.partCode),
        ]
          .map(normPart)
          .filter(Boolean),
      ),
    ).sort();
    return {
      choices: routePartChoices(plan, items, forDay, routeKey, catalog),
      searchParts,
      destinations: routeDestinations(plan, items, routeKey),
    };
  };

  /** Datos del diálogo "¿Con qué pieza lo lleno?" (se leen al abrirlo). */
  const fillPick = fill?.step === 'pick' ? fill : null;
  const fillData = useMemo(() => {
    if (!fillPick) return null;
    const truck = plan.trucks.find((t) => t.id === fillPick.truckId);
    return partPickerData(fillPick.routeKey, truck?.day ?? day);
    // partPickerData lee plan / items / catálogo del render actual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillPick, plan, items, day, catalogParts]);

  /** "+ Agregar pieza": datos del diálogo y camiones de la ruta ese día (o camión nuevo). */
  const addPick = add?.step === 'pick' ? add : null;
  const addData = useMemo(() => {
    if (!addPick) return null;
    const name = routeLabel(addPick.routeKey);
    const dayTrucks = plan.trucks.filter((t) => t.day === day && t.routeKey === addPick.routeKey);
    const trucks: AddPieceTruckOption[] = [
      ...dayTrucks.map((t, i) => ({ truckId: t.id, label: `Camión ${i + 1} ${name}` })),
      { truckId: null, label: dayTrucks.length === 0 ? `Camión nuevo ${name} (se agrega)` : 'Camión nuevo (se agrega)' },
    ];
    return { ...partPickerData(addPick.routeKey, day), trucks, title: `${name} · ${label}` };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addPick, plan, items, day, catalogParts]);

  /** Agrega la pieza; si deja un camión con capacidad arriba de 100 %, pregunta antes. */
  const tryAddPiece = (
    routeKey: string,
    truckId: string | null,
    partCode: string,
    gmDestination: string,
    pieces: number,
    confirmed = false,
  ) => {
    if (!confirmed) {
      const st = useWeeklyPlanStore.getState();
      const sim = truckId
        ? { plan: st.plan, truckId }
        : addTruck(st.plan, st.items, day, routeKey, 'SIMULADO');
      const after = addPieceToTruck(sim.plan, st.items, sim.truckId, partCode, gmDestination, pieces);
      const t = after.trucks.find((x) => x.id === sim.truckId);
      if (t && !isLooseLoad(t) && truckOccupancy(t) > 1 + EPS) {
        setAdd({ step: 'confirm', routeKey, truckId, partCode, gmDestination, pieces, pct: Math.round(truckOccupancy(t) * 100) });
        return;
      }
    }
    setAdd(null);
    useWeeklyPlanStore.getState().addPiece(day, routeKey, truckId, partCode, gmDestination, pieces);
  };

  const handleFill = (truckId: string, routeKey: string, target: 1 | 0.5) => {
    if (!routeBlocksAdvance(plan, items, routeKey)) {
      fillTruck(truckId, target, true);
      return;
    }
    fillTruck(truckId, target, false);
    const after = useWeeklyPlanStore.getState().plan.trucks.find((t) => t.id === truckId);
    // Ruta sin adelanto y el camión no llegó a la meta (haya o no algo que adelantar): se pregunta
    // por extra en lugar de no hacer nada. El diálogo sustituye al aviso de "no se puede adelantar".
    if (after && truckOccupancy(after) < target - EPS) {
      useWeeklyPlanStore.setState({ lastMessage: null });
      setConfirm({ truckId, target });
    }
  };

  // Ronda 5: todas las rutas (FedEx incluidas) tienen camiones; las sin capacidad son carga suelta.
  const truckRoutes = routes;

  return (
    <section
      data-testid="day-detail"
      data-day={day}
      aria-label={`Detalle ${label}`}
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold text-slate-900">{`Detalle del ${label}`}</h3>
        <DownloadBadge status={dayStatus} />
        {shipped && (
          <span
            data-testid="day-already-sent"
            title="Día anterior a hoy (solo informativo: todo sigue editable)"
            className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700"
          >
            ✓ Ya enviado
          </span>
        )}
        {onDownload && (
          <DownloadDayButton
            label={label}
            disabled={weeklyDayToOrders(plan, day).length === 0}
            onClick={onDownload}
          />
        )}
      </div>

      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <div className="min-w-0 space-y-4">
            <DayStrip days={plan.days} currentDay={day} statusByDay={statusByDay} />

            {truckRoutes.length === 0 && (
              <p className="text-sm text-slate-500">Sin demanda ni camiones esta semana.</p>
            )}

            {truckRoutes.map((routeKey) => {
              const status = routeDayStatus(plan, items, day, routeKey);
              const trucks = plan.trucks.filter((t) => t.day === day && t.routeKey === routeKey);
              const pending = pendingPartsFor(plan, items, day, routeKey);
              const name = routeLabel(routeKey);
              const idle = trucks.length === 0 && pending.length === 0;
              return (
                <div
                  key={routeKey}
                  data-testid={`detail-route-${routeKey}`}
                  className="space-y-2 border-t border-slate-100 pt-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-800">
                      {name}
                      {isFedexRoute(routeKey) && <span className="ml-1 text-xs font-normal text-slate-400">(FedEx)</span>}
                    </h4>
                    <TruckCountStepper
                      value={trucks.length}
                      label={`${name} ${label}`}
                      onChange={(n) => setTruckCount(day, routeKey, n)}
                    />
                    <button
                      type="button"
                      aria-label={`Agregar pieza ${name} ${label}`}
                      title="Agregar cualquier pieza a este día y ruta (aunque no haya demanda)"
                      onClick={() => setAdd({ step: 'pick', routeKey })}
                      className="inline-flex items-center rounded-md border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                    >
                      + Agregar pieza
                    </button>
                    {status.late && (
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                        Retraso
                      </span>
                    )}
                    {status.surplusPieces > 0 && (
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                        {`Sobra ${fmt(status.surplusPieces)} pzs`}
                      </span>
                    )}
                    {status.extraPallets > 0 && (
                      <span className="rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700">
                        {`+${status.extraPallets} tar extra`}
                      </span>
                    )}
                  </div>
                  {!idle && (
                    <>
                      {trucks.length > 0 && (
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {trucks.map((t, i) => (
                            <WeeklyTruckCard
                              key={t.id}
                              truck={t}
                              name={`Camión ${i + 1} ${name}`}
                              trailerTypes={trailerTypes}
                              editable
                              shipped={shipped}
                              menuDays={menuDays}
                              menuTrucks={menuTrucksFor(routeKey)}
                              onFill={(target) =>
                                !isLooseLoad(t) &&
                                setFill({
                                  step: 'pick',
                                  truckId: t.id,
                                  routeKey,
                                  name: `Camión ${i + 1} ${name}`,
                                  target,
                                })
                              }
                              onRemove={() => removeTruck(t.id)}
                              onTrailerType={(id) => setTrailerType(t.id, id)}
                              onMove={askQuantity}
                              onPassToToday={
                                passDay ? (src) => passToToday(src, routeKey) : undefined
                              }
                            />
                          ))}
                        </div>
                      )}
                      <PendingTray
                        day={day}
                        routeKey={routeKey}
                        parts={pending}
                        editable
                        menuDays={menuDays}
                        menuTrucks={menuTrucksFor(routeKey)}
                        onMove={askQuantity}
                        onPassToToday={passDay ? (src) => passToToday(src, routeKey) : undefined}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <OtherDaysPanel
            groups={otherDaysPending(plan, items, day, truckRoutes)}
            loaded={otherDaysLoaded(plan, day, truckRoutes)}
            removed={removedDemand(plan, items).filter((r) => truckRoutes.includes(r.routeKey))}
            editable
            today={today}
            menuDays={menuDays}
            menuTrucksFor={menuTrucksFor}
            onMove={askQuantity}
          />
        </div>
      </DndContext>

      {addPick && addData && (
        <AddPieceDialog
          title={addData.title}
          choices={addData.choices}
          searchParts={addData.searchParts}
          destinations={addData.destinations}
          trucks={addData.trucks}
          onCancel={() => setAdd(null)}
          onPick={(partCode, gmDestination, pieces, truckId) =>
            tryAddPiece(addPick.routeKey, truckId, partCode, gmDestination, pieces)
          }
        />
      )}

      {add?.step === 'confirm' && (
        <ConfirmDialog
          messages={[overCapacityAddConfirm(add.pct)]}
          confirmLabel="Agregar de todos modos"
          onCancel={() => setAdd(null)}
          onConfirm={() => tryAddPiece(add.routeKey, add.truckId, add.partCode, add.gmDestination, add.pieces, true)}
        />
      )}

      {flow?.step === 'dest' && passDay && (
        <PassToTodayDialog
          partCode={flow.partCode}
          todayLabel={dayLabel(passDay)}
          options={passOptions(flow.routeKey)}
          onCancel={() => setFlow(null)}
          onPick={(key) => {
            if (key === NEW_TRUCK_KEY) askQuantityNewTruck(flow.src, { day: passDay, routeKey: flow.routeKey });
            else if (key === PENDING_KEY) askQuantity(flow.src, { kind: 'pending', day: passDay });
            else askQuantity(flow.src, { kind: 'truck', truckId: key });
          }}
        />
      )}

      {flow?.step === 'qty' && (
        <QuantityDialog
          partCode={flow.partCode}
          destLabel={flow.destLabel}
          options={flow.options}
          piecesPerPallet={flow.piecesPerPallet}
          onCancel={() => setFlow(null)}
          onPick={(pieces) => {
            setFlow(null);
            attemptMove({ ...flow.src, pieces }, flow.dst, flow.newTruck);
          }}
        />
      )}

      {flow?.step === 'confirm' && (
        <ConfirmDialog
          messages={[
            ...(flow.advance ? [ADVANCE_CONFIRM] : []),
            ...(flow.overCapacityPct !== null ? [overCapacityConfirm(flow.overCapacityPct)] : []),
          ]}
          confirmLabel={flow.overCapacityPct === null ? 'Adelantar' : 'Mover de todos modos'}
          onCancel={() => setFlow(null)}
          onConfirm={() => {
            setFlow(null);
            doMove(
              flow.src,
              flow.dst,
              { allowAdvance: flow.advance, allowOverCapacity: flow.overCapacityPct !== null },
              flow.newTruck,
            );
          }}
        />
      )}

      {fillPick && fillData && (
        <FillPartDialog
          target={fillPick.target}
          truckName={fillPick.name}
          choices={fillData.choices}
          searchParts={fillData.searchParts}
          destinations={fillData.destinations}
          onCancel={() => setFill(null)}
          onAuto={() => {
            setFill(null);
            handleFill(fillPick.truckId, fillPick.routeKey, fillPick.target);
          }}
          onPick={(partCode, gmDestination, pieces) =>
            fillWithPart(fillPick.truckId, fillPick.target, partCode, gmDestination, pieces)
          }
        />
      )}

      {fill?.step === 'confirm' && (
        <ConfirmDialog
          messages={[ADVANCE_CONFIRM]}
          confirmLabel="Adelantar"
          altLabel="Sin adelantar"
          onCancel={() => setFill(null)}
          onAlt={() => {
            setFill(null);
            fillTruckWithPart(fill.truckId, fill.target, fill.partCode, fill.gmDestination, {
              pieces: fill.pieces,
            });
          }}
          onConfirm={() => {
            setFill(null);
            fillTruckWithPart(fill.truckId, fill.target, fill.partCode, fill.gmDestination, {
              pieces: fill.pieces,
              allowAdvance: true,
            });
          }}
        />
      )}

      {confirm && (
        <ConfirmExtraDialog
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            fillTruck(confirm.truckId, confirm.target, true);
            setConfirm(null);
          }}
        />
      )}
    </section>
  );
}

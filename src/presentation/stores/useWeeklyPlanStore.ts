import { create } from 'zustand';
import {
  addPieceToTruck as addPieceToTruckPure,
  addTruck,
  changedSinceDownload,
  createDebouncedWriter,
  downloadedDays,
  emptyPlan,
  fillTruck as fillTruckPure,
  fillTruckWithPart as fillTruckWithPartPure,
  foldWeekDemand,
  isHydrating,
  isLooseLoad,
  loadWeeklyPlan,
  movePallets,
  nextShippingDay,
  planningToday,
  planningWeek,
  readVersioned,
  recordChange,
  refillDay,
  registerRehydrator,
  removeTrucks,
  saveWeeklyPlan,
  sourceBlock,
  setTruckCount as setTruckCountPure,
  todayYYYYMMDD,
  weekDemandItems,
  WEEKLY_UI_KEY,
  WEEKLY_UI_VERSION,
  weeklyDayToOrders,
  writeVersioned,
  type AuditActionType,
  type ChangeInput,
  type DemandItem,
  type DownloadedDay,
  type EdiOrder,
  type FillResult,
  type FillWithPartOptions,
  type MoveOptions,
  type MoveOutcome,
  type MoveSource,
  type MoveTarget,
  type WeeklyPlan,
  type Ymd,
} from '@infrastructure/index';
import { dayLabel, looseNoFillText, routeLabel } from '../components/weekly/weekLabels';
import { usePlanStore } from './usePlanStore';
import { isSyncing, stripTag, syncHooks, withTag, type Tagged } from './syncHooks';
import { describeMove, truckName } from './weeklyChangeText';

const MAX_HISTORY = 30;
const DEFAULT_TRAILER_TYPE = '53FT_SECA';

/** 'days' = Planear semana: detalle de un día con navegación LUN–SÁB (Ronda 5). */
export type WeeklyView = 'today' | 'tomorrow' | 'week' | 'days';
type MoveRejectReason = Extract<MoveOutcome, { ok: false }>['reason'];

export const MOVE_REASON_TEXT: Record<MoveRejectReason, string> = {
  NO_ADVANCE: 'Este destino no se puede adelantar',
  OVER_CAPACITY: 'No cabe: el camión ya está lleno',
  ROUTE_MISMATCH: 'Ese camión va a otra ruta',
};

export interface WeeklyPlanState {
  today: Ymd;
  plan: WeeklyPlan;
  items: DemandItem[];
  /**
   * Días con Plan del Día GM descargado (última descarga de cada fecha). Solo informativo:
   * ningún día se bloquea; descargar no congela camiones ni demanda (Ronda 4c).
   */
  downloaded: Map<Ymd, DownloadedDay>;
  view: WeeklyView;
  selectedDay: Ymd | null;
  /**
   * Día elegido en la vista Días (se guarda). Al cambiar de semana se usa el mismo día de la
   * semana (ver planViewDay).
   */
  planDay: Ymd | null;
  /**
   * 0 = semana de hoy (Ronda 7: la LUN–SÁB que contiene a hoy; el domingo, la del lunes siguiente);
   * < 0 = semanas anteriores; > 0 = semanas siguientes. Todas se editan igual.
   */
  weekOffset: number;
  /** true después del primer init (para que init sea idempotente). */
  initialized: boolean;
  lastMessage: string | null;
  /** Deshacer/rehacer; `syncTag` liga la entrada con la del tablero de Plan del día. */
  history: Tagged<WeeklyPlan>[];
  future: Tagged<WeeklyPlan>[];
  /**
   * Semana de las pilas de deshacer/rehacer y del día seleccionado leídos del storage al
   * arrancar; el primer init de esa misma semana los conserva.
   */
  hydratedWeekKey: string | null;
  init: (today?: Ymd) => void;
  syncDemand: (demandByDate: Record<string, EdiOrder[]>) => void;
  setTruckCount: (day: Ymd, routeKey: string, n: number) => void;
  refill: (day: Ymd, routeKey: string) => void;
  fillTruck: (truckId: string, target: 1 | 0.5, allowExtra: boolean) => FillResult;
  /**
   * Llenar / Llenar a la mitad solo con la pieza elegida (pendiente → adelanto → extra).
   * opts.allowAdvance: el usuario confirmó adelantar Springhill / Factory Zero.
   */
  fillTruckWithPart: (
    truckId: string,
    target: 1 | 0.5,
    partCode: string,
    gmDestination: string,
    opts?: FillWithPartOptions,
  ) => FillResult;
  /** opts: avisos que el usuario ya confirmó (adelantar un destino sin adelanto, sobrecupo). */
  move: (src: MoveSource, dst: MoveTarget, opts?: MoveOptions) => MoveOutcome;
  /**
   * "Agregar camión hoy y cargar": un camión más de la ruta ese día (se rellena con su
   * pendiente) y ahí se mueve `src`. Un solo paso de deshacer; si el movimiento se rechaza,
   * no se agrega el camión.
   */
  addTruckAndMove: (day: Ymd, routeKey: string, src: MoveSource, opts?: MoveOptions) => MoveOutcome;
  /**
   * "+ Agregar pieza": `pieces` piezas de la parte en ese camión (o, con truckId null, en un
   * camión nuevo de la ruta ese día), haya o no demanda: primero el pendiente del día, lo demás
   * extra. Un solo paso de deshacer y una entrada de memoria. false si no cambió nada.
   */
  addPiece: (day: Ymd, routeKey: string, truckId: string | null, partCode: string, gmDestination: string, pieces: number) => boolean;
  /** Cambia el tipo de remolque de un camión. */
  setTrailerType: (truckId: string, trailerTypeId: string) => void;
  /**
   * Quita ese camión: su carga no extra vuelve a pendiente; lo que adelantó de otros días
   * regresa a su día; las líneas extra desaparecen.
   */
  removeTruck: (truckId: string) => void;
  undo: () => void;
  redo: () => void;
  setView: (view: WeeklyView) => void;
  selectDay: (day: Ymd | null) => void;
  /** Vista Días: elige el día que se planea. */
  setPlanDay: (day: Ymd) => void;
  /**
   * Vuelve a leer qué días tienen Plan del Día GM descargado (tras descargar). Solo informativo:
   * no cambia el plan ni el historial.
   */
  refreshDownloads: () => void;
  /** Carga la semana `offset` respecto a la semana de hoy (negativo = anteriores, positivo = siguientes). */
  goToWeek: (offset: number) => void;
  /**
   * Sincronía: aplica el reflejo de una edición del tablero de Plan del día (un paso de
   * deshacer con la etiqueta `tag`). Sin memoria de cambios propia ni nueva sincronía.
   */
  applyFromBoard: (next: WeeklyPlan, tag: string) => void;
  /** Sincronía: deshace/rehace la entrada con esa etiqueta si es la de arriba. true si lo hizo. */
  popPaired: (op: 'undo' | 'redo', tag: string) => boolean;
}

function pushHistory(history: Tagged<WeeklyPlan>[], current: WeeklyPlan, tag?: string | null): Tagged<WeeklyPlan>[] {
  const next = [...history, withTag(structuredClone(stripTag(current)), tag)];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

const itemsFor = (demandByDate: Record<string, EdiOrder[]>, days: Ymd[]): DemandItem[] =>
  weekDemandItems(foldWeekDemand(demandByDate, days));

/**
 * Etiqueta informativa del día: cuándo se descargó su plan y si el plan cambió después
 * (hay que volver a descargar para actualizar los documentos). null si no se ha descargado.
 */
export function dayDownloadStatus(
  state: Pick<WeeklyPlanState, 'plan' | 'downloaded'>,
  day: Ymd,
): { downloadedAt: string | null; downloads: number; changed: boolean } | null {
  const d = state.downloaded.get(day);
  if (!d) return null;
  return { downloadedAt: d.downloadedAt, downloads: d.downloads, changed: changedSinceDownload(d, weeklyDayToOrders(state.plan, day)) };
}

/**
 * Día de la vista Hoy: hoy real (viernes y sábado incluidos; el domingo cuenta como el lunes,
 * Ronda 7) si cae en la semana abierta; si no, el primer día de esa semana.
 */
export function todayViewDay(state: Pick<WeeklyPlanState, 'today' | 'plan'>): Ymd {
  const { days } = state.plan;
  const t = planningToday(state.today);
  return days.includes(t) ? t : (days[0] ?? t);
}

/**
 * Día de la vista Mañana: el siguiente día de envío (viernes → sábado, sábado → lunes). null si no
 * está en la semana abierta (p. ej. sábado: el lunes es de la semana siguiente; setView('tomorrow')
 * la abre).
 */
export function tomorrowViewDay(state: Pick<WeeklyPlanState, 'today' | 'plan'>): Ymd | null {
  const n = nextShippingDay(state.today);
  return state.plan.days.includes(n) ? n : null;
}

/**
 * Día de la vista Días: el elegido si está en la semana; si se eligió en otra semana, el mismo
 * día de la semana en esta; si no se ha elegido, el de la vista Hoy.
 */
export function planViewDay(state: Pick<WeeklyPlanState, 'today' | 'plan' | 'planDay'>): Ymd {
  const { days } = state.plan;
  const pick = state.planDay;
  if (pick && days.includes(pick)) return pick;
  if (pick) {
    const wd = ymdWeekday(pick);
    const same = days.find((d) => ymdWeekday(d) === wd);
    if (same) return same;
  }
  return todayViewDay(state);
}

const ymdWeekday = (ymd: Ymd): number =>
  new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))).getDay();

/** Semanas entre la semana a planear de hoy y la semana que contiene `day` (0 = la de hoy). */
function weekOffsetOf(today: Ymd, day: Ymd): number {
  const monday = (ymd: Ymd) => planningWeek(ymd).days[0]!;
  const ms = (ymd: Ymd) => new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))).getTime();
  return Math.round((ms(monday(day)) - ms(monday(today))) / (7 * 24 * 3600 * 1000));
}

/** Mismo día de la semana, `weeks` semanas antes/después (planningWeek conserva la semana). */
function shiftWeeks(ymd: Ymd, weeks: number): Ymd {
  const d = new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
  d.setDate(d.getDate() + weeks * 7);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

interface WeeklyUiData {
  weekKey: string;
  view: WeeklyView;
  selectedDay: Ymd | null;
  planDay?: Ymd | null;
  history: Tagged<WeeklyPlan>[];
  future: Tagged<WeeklyPlan>[];
}

const VIEWS: WeeklyView[] = ['today', 'tomorrow', 'week', 'days'];
const isPlan = (v: unknown): v is WeeklyPlan =>
  !!v &&
  typeof v === 'object' &&
  (v as WeeklyPlan).version === 1 &&
  Array.isArray((v as WeeklyPlan).trucks) &&
  Array.isArray((v as WeeklyPlan).moves) &&
  Array.isArray((v as WeeklyPlan).days);

/** Lee vista, día seleccionado y pilas de deshacer guardados (defensivo; nunca escribe). */
function loadWeeklyUi(): Pick<WeeklyPlanState, 'view' | 'selectedDay' | 'planDay' | 'history' | 'future' | 'hydratedWeekKey'> {
  const d = readVersioned<Partial<WeeklyUiData>>(WEEKLY_UI_KEY, WEEKLY_UI_VERSION);
  const ok = !!d && typeof d === 'object' && !Array.isArray(d);
  const view = ok && VIEWS.includes(d.view as WeeklyView) ? (d.view as WeeklyView) : 'week';
  const weekKey = ok && typeof d.weekKey === 'string' ? d.weekKey : null;
  const stack = (v: unknown) => (Array.isArray(v) && v.every(isPlan) ? (v as WeeklyPlan[]).slice(-MAX_HISTORY) : []);
  return {
    view,
    selectedDay: ok && typeof d.selectedDay === 'string' ? d.selectedDay : null,
    planDay: ok && typeof d.planDay === 'string' && /^\d{8}$/.test(d.planDay) ? d.planDay : null,
    history: ok ? stack(d.history) : [],
    future: ok ? stack(d.future) : [],
    hydratedWeekKey: weekKey,
  };
}

const initialToday = todayYYYYMMDD();
const initialWeek = planningWeek(initialToday);

export const useWeeklyPlanStore = create<WeeklyPlanState>((set, get) => {
  /** Aplica un plan nuevo: historia, limpia futuro y guarda. Mismo objeto → no-op. */
  /**
   * Acción manual: guarda, refleja el cambio en el tablero de Plan del día (si está ligado a un
   * día que cambió) y deja un solo paso de deshacer para las dos pantallas.
   */
  const commit = (next: WeeklyPlan): void => {
    const { plan, history } = get();
    if (next === plan) return;
    saveWeeklyPlan(next);
    const tag = isSyncing() ? null : (syncHooks.weeklyChanged?.(plan, next) ?? null);
    if (tag) syncNote = 'también en Plan del día';
    set({ plan: next, history: pushHistory(history, plan, tag), future: [], lastMessage: null });
  };
  /** Nota para la entrada de memoria de la acción en curso (el tablero también cambió). */
  let syncNote: string | undefined;

  /** Camión de carga suelta (Springhill / Factory Zero): sin capacidad, "Llenar" no aplica. */
  const looseTruck = (truckId: string): boolean => {
    const truck = get().plan.trucks.find((t) => t.id === truckId);
    return truck !== undefined && isLooseLoad(truck);
  };

  /** Carga una semana guardada tal cual (descargar no la cambia) y lee qué días se descargaron. */
  const loadWeek = (weekKey: string, days: Ymd[], saveEmpty: boolean) => {
    const saved = loadWeeklyPlan(weekKey);
    const plan = saved ?? emptyPlan(weekKey, days);
    if (!saved && saveEmpty) saveWeeklyPlan(plan);
    return {
      plan,
      items: itemsFor(usePlanStore.getState().ediDemandByDate, plan.days),
      downloaded: downloadedDays(plan.days),
    };
  };

  /** Entrada de memoria del planeador (semana actual). */
  const log = (input: Omit<ChangeInput, 'origin' | 'week'>) => {
    const note = syncNote;
    syncNote = undefined;
    const details = [input.details, note].filter(Boolean).join(' · ') || undefined;
    return recordChange({ origin: 'planeador', week: get().plan.weekKey, ...input, details });
  };

  const truckOf = (truckId: string) => get().plan.trucks.find((t) => t.id === truckId);
  const pzs = (n: number) => `${n.toLocaleString('es-MX')} pzs`;

  /** Movimiento ya aplicado: entrada con origen/destino/piezas. */
  const logMove = (before: WeeklyPlan, after: WeeklyPlan, src: MoveSource, dst: MoveTarget, override?: AuditActionType) => {
    const block = sourceBlock(before, get().items, src);
    const t = describeMove(before, after, src, dst, get().today, block);
    log({
      action: override ?? t.action,
      summary: override === 'PASSED_TO_TODAY' ? t.summary.replace(/^[^:]+:/, 'Pasado a hoy:') : t.summary,
      day: t.day,
      before: t.before.from,
      after: t.before.to,
    });
  };

  /**
   * Tras deshacer/rehacer: si la entrada venía de una acción sincronizada, el tablero hace lo
   * mismo; si no, el tablero (si está ligado a un día que cambió) se pone al día. true si el
   * tablero también cambió.
   */
  const afterUndoRedo = (op: 'undo' | 'redo', before: WeeklyPlan, after: WeeklyPlan, tag: string | undefined): boolean => {
    if (isSyncing()) return false;
    if (tag && syncHooks.partner?.('weekly', op, tag)) return true;
    return (syncHooks.weeklyChanged?.(before, after) ?? null) !== null;
  };

  return {
    today: initialToday,
    plan: emptyPlan(initialWeek.weekKey, initialWeek.days),
    items: [],
    downloaded: new Map<Ymd, DownloadedDay>(),
    weekOffset: 0,
    initialized: false,
    lastMessage: null,
    // Rehidratación al crear el store: vista, día seleccionado y deshacer/rehacer.
    ...loadWeeklyUi(),

    init: (today = todayYYYYMMDD()) => {
      const { weekKey, days } = planningWeek(today);
      const curr = get();
      // Ya inicializado y mismo día: conserva la semana abierta (la de hoy o la que Jarek eligió a
      // mano en esta sesión), plan, historia y vista; re-sincroniza demanda y lee los días que se
      // descargaron mientras tanto (p. ej. desde Plan del día).
      if (
        curr.initialized &&
        curr.today === today &&
        (curr.weekOffset !== 0 || curr.plan.weekKey === weekKey)
      ) {
        set({ items: itemsFor(usePlanStore.getState().ediDemandByDate, curr.plan.days) });
        get().refreshDownloads();
        return;
      }
      // Ronda 7: al abrir siempre se arranca en la semana de hoy. Lo guardado de otra semana
      // (weekKey viejo) no manda a esa semana: deshacer/rehacer y día seleccionado solo se
      // conservan si son de esta semana; el día de la vista Días, solo si cae en esta semana.
      const keep = !curr.initialized && curr.weekOffset === 0 && curr.hydratedWeekKey === weekKey;
      const inWeek = (d: Ymd | null) => (d !== null && days.includes(d) ? d : null);
      set({
        today,
        ...loadWeek(weekKey, days, true),
        selectedDay: keep ? inWeek(curr.selectedDay) : null,
        planDay: inWeek(curr.planDay),
        weekOffset: 0,
        initialized: true,
        lastMessage: null,
        history: keep ? curr.history : [],
        future: keep ? curr.future : [],
      });
    },

    syncDemand: (demandByDate) => {
      set({ items: itemsFor(demandByDate, get().plan.days) });
    },

    setTruckCount: (day, routeKey, n) => {
      const { plan, items } = get();
      const next = setTruckCountPure(plan, items, day, routeKey, n, DEFAULT_TRAILER_TYPE);
      if (next === plan) return;
      const count = (p: WeeklyPlan) => p.trucks.filter((t) => t.day === day && t.routeKey === routeKey).length;
      commit(next);
      log({
        action: 'TRUCK_COUNT_CHANGED',
        summary: `Camiones ${routeLabel(routeKey)} ${dayLabel(day)}: ${count(plan)} → ${count(next)}`,
        day,
        before: count(plan),
        after: count(next),
      });
    },

    refill: (day, routeKey) => {
      const { plan, items } = get();
      const next = refillDay(plan, items, day, routeKey);
      if (next === plan) return;
      commit(next);
      log({ action: 'ROUTE_REFILLED', summary: `Rellenado ${routeLabel(routeKey)} ${dayLabel(day)}`, day });
    },

    fillTruck: (truckId, target, allowExtra) => {
      const { plan, items } = get();
      if (looseTruck(truckId)) {
        set({ lastMessage: looseNoFillText(truckOf(truckId)!.routeKey) });
        return { plan, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };
      }
      const r = fillTruckPure(plan, items, truckId, target, allowExtra);
      const before = plan.trucks.find((t) => t.id === truckId);
      const after = r.plan.trucks.find((t) => t.id === truckId);
      const addedNothing =
        r.plan === plan ||
        (before !== undefined &&
          after !== undefined &&
          after.lines.length === before.lines.length &&
          r.plan.moves.length === plan.moves.length);
      if (addedNothing) {
        if (r.blockedAdvance) set({ lastMessage: MOVE_REASON_TEXT.NO_ADVANCE });
        return { ...r, plan };
      }
      commit(r.plan);
      const t = truckOf(truckId);
      log({
        action: 'TRUCK_FILLED',
        summary: `${target === 1 ? 'Llenar' : 'Llenar a la mitad'} (automático): ${truckName(r.plan, truckId)}${
          r.advancedPieces > 0 ? ` · adelantó ${pzs(r.advancedPieces)}` : ''
        }${r.extraPallets > 0 ? ` · ${r.extraPallets} tarimas extra` : ''}`,
        day: t?.day,
        after: { advancedPieces: r.advancedPieces, extraPallets: r.extraPallets },
      });
      return r;
    },

    fillTruckWithPart: (truckId, target, partCode, gmDestination, opts) => {
      const { plan, items } = get();
      if (looseTruck(truckId)) {
        set({ lastMessage: looseNoFillText(truckOf(truckId)!.routeKey) });
        return { plan, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };
      }
      const r = fillTruckWithPartPure(plan, items, truckId, target, partCode, gmDestination, opts);
      if (r.plan === plan) {
        if (!r.needsPieces) set({ lastMessage: 'No se agregó nada: el camión ya está en la meta' });
        return r;
      }
      const piecesOf = (p: WeeklyPlan) =>
        p.trucks.find((t) => t.id === truckId)?.lines.reduce((acc, l) => acc + l.pieces, 0) ?? 0;
      commit(r.plan);
      log({
        action: 'TRUCK_FILLED',
        summary: `${target === 1 ? 'Llenar' : 'Llenar a la mitad'} con ${partCode} → ${gmDestination}: ${truckName(r.plan, truckId)} +${pzs(
          piecesOf(r.plan) - piecesOf(plan),
        )}${r.advancedPieces > 0 ? ` (adelantó ${pzs(r.advancedPieces)})` : ''}`,
        day: truckOf(truckId)?.day,
        before: piecesOf(plan),
        after: piecesOf(r.plan),
      });
      return r;
    },

    move: (src, dst, opts) => {
      const { plan, items } = get();
      const r = movePallets(plan, items, src, dst, opts);
      if (!r.ok) {
        set({ lastMessage: MOVE_REASON_TEXT[r.reason] });
        return r;
      }
      if (r.plan === plan) return r;
      commit(r.plan);
      logMove(plan, r.plan, src, dst);
      return r;
    },

    addTruckAndMove: (day, routeKey, src, opts) => {
      const { plan, items } = get();
      const added = addTruck(plan, items, day, routeKey, DEFAULT_TRAILER_TYPE);
      const dst: MoveTarget = { kind: 'truck', truckId: added.truckId };
      const r = movePallets(added.plan, items, src, dst, opts);
      if (!r.ok) {
        set({ lastMessage: MOVE_REASON_TEXT[r.reason] });
        return r;
      }
      commit(r.plan);
      logMove(added.plan, r.plan, src, dst, day === planningToday(get().today) ? 'PASSED_TO_TODAY' : undefined);
      return r;
    },

    addPiece: (day, routeKey, truckId, partCode, gmDestination, pieces) => {
      const { plan, items } = get();
      const n = Math.floor(pieces);
      if (!(n > 0) || !partCode.trim()) return false;
      let base = plan;
      let target = truckId;
      if (!target || !plan.trucks.some((t) => t.id === target && t.day === day && t.routeKey === routeKey)) {
        const added = addTruck(plan, items, day, routeKey, DEFAULT_TRAILER_TYPE);
        base = added.plan;
        target = added.truckId;
      }
      const next = addPieceToTruckPure(base, items, target, partCode, gmDestination, n);
      if (next === base) return false;
      commit(next);
      const part = partCode.trim().toUpperCase();
      log({
        action: 'PIECE_ADDED',
        summary: `Pieza agregada: ${pzs(n)} de ${part} → ${gmDestination} en ${truckName(next, target)}${
          base !== plan ? ' (camión nuevo)' : ''
        }`,
        day,
        after: { partCode: part, gmDestination, pieces: n },
      });
      return true;
    },

    setTrailerType: (truckId, trailerTypeId) => {
      const { plan } = get();
      const truck = plan.trucks.find((t) => t.id === truckId);
      if (!truck || truck.trailerTypeId === trailerTypeId) return;
      const name = truckName(plan, truckId);
      commit({ ...plan, trucks: plan.trucks.map((t) => (t.id === truckId ? { ...t, trailerTypeId } : t)) });
      log({
        action: 'TRAILER_TYPE_CHANGED',
        summary: `Tipo de remolque de ${name}: ${truck.trailerTypeId} → ${trailerTypeId}`,
        day: truck.day,
        before: truck.trailerTypeId,
        after: trailerTypeId,
      });
    },

    removeTruck: (truckId) => {
      const { plan, items } = get();
      const truck = plan.trucks.find((t) => t.id === truckId);
      if (!truck) return;
      const name = truckName(plan, truckId);
      commit(removeTrucks(plan, items, new Set([truckId])));
      log({
        action: 'TRUCK_REMOVED',
        summary: `Quitado ${name} (${pzs(truck.lines.reduce((acc, l) => acc + l.pieces, 0))})`,
        day: truck.day,
        before: truck.lines.map((l) => ({ partCode: l.partCode, gmDestination: l.gmDestination, pieces: l.pieces })),
      });
    },

    undo: () => {
      const { history, future, plan } = get();
      if (history.length === 0) return;
      const top = history[history.length - 1]!;
      const prev = stripTag(top);
      saveWeeklyPlan(prev);
      set({ plan: prev, history: history.slice(0, -1), future: [withTag(structuredClone(plan), top.syncTag), ...future] });
      const both = afterUndoRedo('undo', plan, prev, top.syncTag);
      log({ action: 'UNDO', summary: `Deshacer en el planeador${both ? ' (también en Plan del día)' : ''}` });
    },

    redo: () => {
      const { history, future, plan } = get();
      if (future.length === 0) return;
      const top = future[0]!;
      const next = stripTag(top);
      saveWeeklyPlan(next);
      set({ plan: next, history: pushHistory(history, plan, top.syncTag), future: future.slice(1) });
      const both = afterUndoRedo('redo', plan, next, top.syncTag);
      log({ action: 'REDO', summary: `Rehacer en el planeador${both ? ' (también en Plan del día)' : ''}` });
    },

    applyFromBoard: (next, tag) => {
      const { plan, history } = get();
      if (next === plan) return;
      saveWeeklyPlan(next);
      set({ plan: next, history: pushHistory(history, plan, tag), future: [], lastMessage: null });
    },

    popPaired: (op, tag) => {
      const { history, future, plan } = get();
      if (op === 'undo') {
        const top = history[history.length - 1];
        if (!top || top.syncTag !== tag) return false;
        const prev = stripTag(top);
        saveWeeklyPlan(prev);
        set({ plan: prev, history: history.slice(0, -1), future: [withTag(structuredClone(plan), tag), ...future], lastMessage: null });
        return true;
      }
      const top = future[0];
      if (!top || top.syncTag !== tag) return false;
      const next = stripTag(top);
      saveWeeklyPlan(next);
      set({ plan: next, history: pushHistory(history, plan, tag), future: future.slice(1), lastMessage: null });
      return true;
    },

    refreshDownloads: () => {
      set({ downloaded: downloadedDays(get().plan.days) });
    },

    setView: (view) => {
      const { today, plan, weekOffset } = get();
      set({ view });
      // Ronda 7: Hoy siempre muestra hoy (regresa a su semana); Mañana abre la semana del siguiente
      // día de envío si no es la abierta (sábado → lunes). Solo vista: no cambia datos.
      if (view === 'today' && weekOffset !== 0) get().goToWeek(0);
      if (view === 'tomorrow') {
        const n = nextShippingDay(today);
        if (!plan.days.includes(n)) get().goToWeek(weekOffsetOf(today, n));
      }
    },
    selectDay: (day) => set({ selectedDay: day }),
    setPlanDay: (day) => set({ planDay: day }),

    goToWeek: (offset) => {
      const { today, planDay, weekOffset } = get();
      const target = Math.trunc(offset);
      if (target === 0 && weekOffset === 0) {
        get().init(today);
        return;
      }
      if (target === 0) {
        // Regreso a la semana de hoy: recarga como al abrir pero conserva el día de la vista Días
        // (planViewDay toma el mismo día de la semana).
        set({ initialized: false, weekOffset: 0, hydratedWeekKey: null });
        get().init(today);
        set({ planDay });
        return;
      }
      // Otra semana (anterior o siguiente): se edita igual que la de hoy. Una semana vacía no se
      // guarda hasta que se edite.
      const { weekKey, days } = planningWeek(shiftWeeks(today, target));
      set({
        ...loadWeek(weekKey, days, false),
        selectedDay: null,
        weekOffset: target,
        lastMessage: null,
        history: [],
        future: [],
      });
    },
  };
});

// ---------------------------------------------------------------------------
// Persistencia de vista, día seleccionado y deshacer/rehacer (los planes por semana se
// guardan aparte en cada commit). Las rehidrataciones no escriben.
// ---------------------------------------------------------------------------

const weeklyUiWriter = createDebouncedWriter(() => {
  const s = useWeeklyPlanStore.getState();
  const data: WeeklyUiData = {
    weekKey: s.plan.weekKey,
    view: s.view,
    selectedDay: s.selectedDay,
    planDay: s.planDay,
    history: s.history,
    future: s.future,
  };
  writeVersioned(WEEKLY_UI_KEY, WEEKLY_UI_VERSION, data);
});

useWeeklyPlanStore.subscribe((state, prev) => {
  if (isHydrating() || !state.initialized) return;
  if (
    state.view !== prev.view ||
    state.selectedDay !== prev.selectedDay ||
    state.planDay !== prev.planDay ||
    state.history !== prev.history ||
    state.future !== prev.future ||
    state.plan.weekKey !== prev.plan.weekKey
  ) {
    weeklyUiWriter.schedule();
  }
});

registerRehydrator('useWeeklyPlanStore', () => {
  weeklyUiWriter.cancel();
  const { today } = useWeeklyPlanStore.getState();
  useWeeklyPlanStore.setState({ ...loadWeeklyUi(), initialized: false, weekOffset: 0, lastMessage: null });
  useWeeklyPlanStore.getState().init(today);
});

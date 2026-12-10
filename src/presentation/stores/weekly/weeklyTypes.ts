import { type DemandItem, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { type FillResult, type FillWithPartOptions } from '@domain/weekly/WeeklyPlanFill';
import { type MoveOptions, type MoveOutcome, type MoveSource, type MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { type DownloadedDay } from '@presentation/gateway';
import { type Tagged } from '@presentation/stores/syncHooks';

export const MAX_HISTORY = 30;
export const DEFAULT_TRAILER_TYPE = '53FT_SECA';

/** 'days' = Planear semana: detalle de un día con navegación LUN–SÁB (Ronda 5). */
export type WeeklyView = 'today' | 'tomorrow' | 'week' | 'days';
export type MoveRejectReason = Extract<MoveOutcome, { ok: false }>['reason'];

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
  /** Domingo opcional: carga extraordinaria en domingo (su demanda se queda en él). */
  addSunday: () => void;
  removeSunday: () => void;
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

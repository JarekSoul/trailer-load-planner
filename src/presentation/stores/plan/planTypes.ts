import type { OrderRecord } from '@application/ports';
import type { Destination, LoadPlan, PartNumber, TrailerType } from '@domain/entities';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { type UpcomingPlanningDay } from '@domain/shipping/EdiPlanning';
import { type AuditLogEntry } from '@presentation/gateway';
import { type Tagged } from '@presentation/stores/syncHooks';

export interface DailyOrderItem extends OrderRecord {
  date: string;
}


/**
 * Resultado de una edición del tablero. Un tablero ligado al planeador semanal puede rechazarla
 * (mezclar rutas) o traer un aviso (adelanto, sobra). Ningún día se bloquea (Ronda 4c).
 */
export type BoardEditResult = { ok: true; notice?: string } | { ok: false; reason: string };

export interface WeeklyLoadResult {
  /** Tarimas que no quedaron igual que en el planeador */
  unplaced: number;
  /** Los camiones del día traen tipos de remolque distintos */
  mixedTrailerTypes: boolean;
  /** Nombre del tipo de remolque que se usó para todos */
  trailerTypeName: string;
}

/** Lo que trae una carga de EDI ya revisada en el modal. */
export interface ApplyEdiInput {
  /** Fecha ISO de hoy (el tablero toma los pedidos de hoy) */
  todayIso: string;
  dailyOrders: DailyOrderItem[];
  todayOrders: EdiOrder[];
  tomorrowOrders: EdiOrder[];
  originalTodayOrders: EdiOrder[];
  upcomingDays: UpcomingPlanningDay[];
  loadedFor: string;
  demandByDate: Record<string, EdiOrder[]>;
  fileNames: string[];
  advancedPieces: number;
}

export interface PlanState {
  date: string;
  truckCount: number;
  trailerTypeId: string;
  orders: DailyOrderItem[];
  ediOriginalTodayOrders: EdiOrder[];
  ediTodayOrders: EdiOrder[];
  ediTomorrowOrders: EdiOrder[];
  /** Próximos días a planear del EDI (viernes → sábado y lunes) */
  ediUpcomingDays: UpcomingPlanningDay[];
  /** YYYYMMDD del día en que se cargó el EDI */
  ediLoadedFor: string;
  /** Demanda cruda del EDI por fecha (YYYYMMDD), para el planeador semanal */
  ediDemandByDate: Record<string, EdiOrder[]>;
  plan: LoadPlan | null;
  /** Fecha ISO cuyo tablero se tomó del planeador semanal ('' si ninguna) */
  weeklySourceDay: string;
  extraTrucksNeeded: number;
  /** Deshacer/rehacer del tablero; `syncTag` liga la entrada con la del planeador semanal. */
  history: Tagged<LoadPlan>[];
  future: Tagged<LoadPlan>[];
  setDate: (date: string) => void;
  setTruckCount: (count: number) => BoardEditResult;
  setTrailerTypeId: (typeId: string) => void;
  setOrders: (orders: DailyOrderItem[]) => void;
  setEdiSnapshot: (
    todayOrders: EdiOrder[],
    tomorrowOrders: EdiOrder[],
    originalTodayOrders?: EdiOrder[],
    upcomingDays?: UpcomingPlanningDay[],
    loadedFor?: string,
  ) => void;
  setEdiDemandByDate: (demandByDate: Record<string, EdiOrder[]>) => void;
  /**
   * Carga un EDI nuevo: reemplaza la demanda de HOY (día en que se sube) en adelante y los pedidos de
   * hoy; la demanda de días anteriores se conserva como historial. Conserva el tablero y el
   * planeador (camiones/moves). Antes toma una foto (con el EDI anterior) y deja en la
   * memoria la entrada con el diff. Regresa esa entrada.
   */
  applyEdi: (input: ApplyEdiInput) => AuditLogEntry;
  addOrder: (order: DailyOrderItem) => BoardEditResult;
  removeOrder: (index: number) => BoardEditResult;
  loadSavedPlan: (date: string) => Promise<void>;
  autoPlan: (
    parts: PartNumber[],
    destinations: Destination[],
    trailerTypes: TrailerType[],
  ) => Promise<BoardEditResult>;
  movePallet: (
    palletId: string,
    targetTrailerId: string | 'UNASSIGNED',
    targetIndex: number | undefined,
    parts: PartNumber[],
    trailerTypes: TrailerType[],
  ) => BoardEditResult;
  movePartBlock: (
    sourceTrailerId: string | 'UNASSIGNED',
    partCode: string,
    destinationId: string,
    targetTrailerId: string | 'UNASSIGNED',
    parts: PartNumber[],
    trailerTypes: TrailerType[],
  ) => BoardEditResult;
  togglePalletLock: (palletId: string) => BoardEditResult;
  /**
   * Carga los camiones del planeador semanal para el día: pedidos, número de
   * camiones, autoPlan y luego acomoda y fija cada tarima en el trailer de su
   * camión. Regresa cuántas tarimas no se pudieron acomodar igual.
   */
  loadFromWeekly: (
    day: Ymd,
    parts: PartNumber[],
    destinations: Destination[],
    trailerTypes: TrailerType[],
  ) => Promise<WeeklyLoadResult>;
  replanKeepingLocks: (
    parts: PartNumber[],
    destinations: Destination[],
    trailerTypes: TrailerType[],
  ) => BoardEditResult;
  undo: () => void;
  redo: () => void;
  /**
   * Sincronía: aplica el reflejo de un cambio del planeador semanal (un paso de deshacer con la
   * etiqueta `tag`). Sin memoria de cambios propia ni nueva sincronía.
   */
  applyFromWeekly: (plan: LoadPlan, tag: string) => void;
  /** Sincronía: deshace/rehace la entrada con esa etiqueta si es la de arriba. true si lo hizo. */
  popPaired: (op: 'undo' | 'redo', tag: string) => boolean;
  savePlan: (parts: PartNumber[], trailerTypes: TrailerType[]) => Promise<void>;
  exportPlan: (
    parts: PartNumber[],
    trailerTypes: TrailerType[],
    allowDraft?: boolean,
  ) => Promise<Blob>;
}

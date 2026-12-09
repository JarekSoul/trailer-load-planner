import type { LoadPlan } from '@domain/entities';
import { todayYYYYMMDD } from '@domain/shipping/EdiPlanning';
import { PLAN_STATE_KEY, PLAN_STATE_VERSION, readVersioned, recordChange, type ChangeInput } from '@presentation/gateway';
import { stripTag, withTag, type Tagged } from '@presentation/stores/syncHooks';
import { DailyOrderItem, PlanState } from '@presentation/stores/plan/planTypes';

export const MAX_HISTORY = 30;
/** Hoy en hora local (YYYY-MM-DD). Ronda 7: antes era UTC y después de las 6 pm daba mañana. */
export const todayIso = () => {
  const t = todayYYYYMMDD();
  return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
};

export const DEFAULT_SAMPLE_ORDERS: DailyOrderItem[] = [
  { date: todayIso(), partCode: 'NP-4471', pieces: 7500, destinationId: 'saltillo' },
  { date: todayIso(), partCode: 'NP-8820', pieces: 4800, destinationId: 'laredo' },
  { date: todayIso(), partCode: 'NP-3105', pieces: 5400, destinationId: 'monterrey' },
  { date: todayIso(), partCode: 'NP-5590', pieces: 3200, destinationId: 'saltillo' },
];

/** Campos del store que se guardan (todo menos funciones). */
export type PlanData = Pick<
  PlanState,
  | 'date'
  | 'truckCount'
  | 'trailerTypeId'
  | 'orders'
  | 'ediOriginalTodayOrders'
  | 'ediTodayOrders'
  | 'ediTomorrowOrders'
  | 'ediUpcomingDays'
  | 'ediLoadedFor'
  | 'ediDemandByDate'
  | 'plan'
  | 'weeklySourceDay'
  | 'extraTrucksNeeded'
  | 'history'
  | 'future'
>;

export const PERSISTED_FIELDS = [
  'date',
  'truckCount',
  'trailerTypeId',
  'orders',
  'ediOriginalTodayOrders',
  'ediTodayOrders',
  'ediTomorrowOrders',
  'ediUpcomingDays',
  'ediLoadedFor',
  'ediDemandByDate',
  'plan',
  'weeklySourceDay',
  'extraTrucksNeeded',
  'history',
  'future',
] as const satisfies ReadonlyArray<keyof PlanData>;

export const defaultPlanData = (): PlanData => ({
  date: todayIso(),
  truckCount: 2,
  trailerTypeId: '53FT_SECA',
  orders: DEFAULT_SAMPLE_ORDERS,
  ediOriginalTodayOrders: [],
  ediTodayOrders: [],
  ediTomorrowOrders: [],
  ediUpcomingDays: [],
  ediLoadedFor: '',
  ediDemandByDate: {},
  plan: null,
  weeklySourceDay: '',
  extraTrucksNeeded: 0,
  history: [],
  future: [],
});

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const isLoadPlan = (v: unknown): v is LoadPlan =>
  isObj(v) && typeof v.id === 'string' && Array.isArray(v.trailers) && Array.isArray(v.unassigned);

/** Validación por campo: un campo con tipo incorrecto se ignora (queda el valor por defecto). */
export const FIELD_OK: { [K in keyof PlanData]: (v: unknown) => boolean } = {
  date: (v) => typeof v === 'string',
  truckCount: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 1,
  trailerTypeId: (v) => typeof v === 'string' && v !== '',
  orders: Array.isArray,
  ediOriginalTodayOrders: Array.isArray,
  ediTodayOrders: Array.isArray,
  ediTomorrowOrders: Array.isArray,
  ediUpcomingDays: Array.isArray,
  ediLoadedFor: (v) => typeof v === 'string',
  ediDemandByDate: (v) => isObj(v) && Object.values(v).every(Array.isArray),
  plan: (v) => v === null || isLoadPlan(v),
  weeklySourceDay: (v) => typeof v === 'string',
  extraTrucksNeeded: (v) => typeof v === 'number' && Number.isFinite(v),
  history: (v) => Array.isArray(v) && v.every(isLoadPlan),
  future: (v) => Array.isArray(v) && v.every(isLoadPlan),
};

/** Lee el estado guardado (lectura defensiva; nunca escribe). */
export function loadPersistedPlanData(): Partial<PlanData> {
  const data = readVersioned<unknown>(PLAN_STATE_KEY, PLAN_STATE_VERSION);
  if (!isObj(data)) return {};
  const out: Partial<Record<keyof PlanData, unknown>> = {};
  for (const field of PERSISTED_FIELDS) {
    if (field in data && FIELD_OK[field](data[field])) out[field] = data[field];
  }
  return out as Partial<PlanData>;
}

export function persistedSlice(state: PlanState): PlanData {
  const out: Partial<Record<keyof PlanData, unknown>> = {};
  for (const field of PERSISTED_FIELDS) out[field] = state[field];
  return out as PlanData;
}

export const log = (input: Omit<ChangeInput, 'origin'>) => recordChange({ origin: 'plan-diario', ...input });

export function palletLabel(plan: LoadPlan, palletId: string): { text: string; from: string } {
  for (const t of plan.trailers) {
    const p = t.pallets.find((x) => x.id === palletId);
    if (p) return { text: `${p.partCode} (${p.pieces} pzs)`, from: t.id };
  }
  const p = plan.unassigned.find((x) => x.id === palletId);
  return { text: p ? `${p.partCode} (${p.pieces} pzs)` : palletId, from: 'Sin asignar' };
}

export const containerLabel = (id: string) => (id === 'UNASSIGNED' ? 'Sin asignar' : id);

export function pushHistory(history: Tagged<LoadPlan>[], current: LoadPlan | null, tag?: string | null): Tagged<LoadPlan>[] {
  if (!current) return history;
  const next = [...history, withTag(structuredClone(stripTag(current as Tagged<LoadPlan>)), tag)];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

export type BoardLinkState = Pick<PlanState, 'date' | 'plan' | 'weeklySourceDay'>;

/** Día (YYYYMMDD) del planeador al que está ligado el tablero; null si no está ligado. */
export function boardLinkedDay(state: BoardLinkState): string | null {
  if (!state.plan || !state.weeklySourceDay || state.weeklySourceDay !== state.date) return null;
  return state.date.replace(/-/g, '');
}

/** Pedidos del día = lo que hay en el tablero (trailers + sin asignar), por parte + destino. */
export function ordersFromBoard(plan: LoadPlan, date: string): DailyOrderItem[] {
  const acc = new Map<string, DailyOrderItem>();
  for (const p of [...plan.trailers.flatMap((t) => t.pallets), ...plan.unassigned]) {
    const key = `${p.partCode}|||${p.destinationId}`;
    const e = acc.get(key);
    if (e) e.pieces += p.pieces;
    else acc.set(key, { date, partCode: p.partCode, pieces: p.pieces, destinationId: p.destinationId });
  }
  return Array.from(acc.values()).map((o) => ({ ...o, pieces: Math.round(o.pieces * 1000) / 1000 }));
}

/** Campos que acompañan al tablero ligado: pedidos y número de camiones salen del propio tablero. */
export const linkedFields = (plan: LoadPlan, date: string): Pick<PlanData, 'orders' | 'truckCount'> => ({
  orders: ordersFromBoard(plan, date),
  truckCount: Math.max(1, plan.trailers.length),
});

export const nextTrailerId = (plan: LoadPlan): string => {
  const used = new Set(plan.trailers.map((t) => t.id));
  let n = 1;
  while (used.has(`Camión ${n}`)) n++;
  return `Camión ${n}`;
};

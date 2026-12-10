import { foldWeekDemand, nextShippingDay, planningToday, planningWeek, previousSunday, weekKeyOf, type Ymd } from '@domain/weekly/WeekCalendar';
import { weekDemandItems, type DemandItem, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { todayYYYYMMDD } from '@domain/shipping/EdiPlanning';
import { changedSinceDownload, loadWeeklyPlan, readVersioned, WEEKLY_UI_KEY, WEEKLY_UI_VERSION, weeklyDayToOrders } from '@presentation/gateway';
import { stripTag, withTag, type Tagged } from '@presentation/stores/syncHooks';
import { MAX_HISTORY, WeeklyView, WeeklyPlanState } from '@presentation/stores/weekly/weeklyTypes';

export function pushHistory(history: Tagged<WeeklyPlan>[], current: WeeklyPlan, tag?: string | null): Tagged<WeeklyPlan>[] {
  const next = [...history, withTag(structuredClone(stripTag(current)), tag)];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

/**
 * Demanda del EDI doblada en los días de la semana. El domingo anterior se suma al lunes, salvo que la
 * semana anterior ya lo tenga como día planeable (entonces esa demanda vive en ese domingo).
 */
export function foldDemandForWeek(demandByDate: Record<string, EdiOrder[]>, days: Ymd[]): Record<Ymd, EdiOrder[]> {
  const prev = previousSunday(days);
  const prevPlanned = prev !== null && (loadWeeklyPlan(weekKeyOf(prev))?.days.includes(prev) ?? false);
  return foldWeekDemand(demandByDate, days, { foldPrevSunday: !prevPlanned });
}

export const itemsFor = (demandByDate: Record<string, EdiOrder[]>, days: Ymd[]): DemandItem[] =>
  weekDemandItems(foldDemandForWeek(demandByDate, days));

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

export const ymdWeekday = (ymd: Ymd): number =>
  new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))).getDay();

/** Semanas entre la semana a planear de hoy y la semana que contiene `day` (0 = la de hoy). */
export function weekOffsetOf(today: Ymd, day: Ymd): number {
  const monday = (ymd: Ymd) => planningWeek(ymd).days[0]!;
  const ms = (ymd: Ymd) => new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))).getTime();
  return Math.round((ms(monday(day)) - ms(monday(today))) / (7 * 24 * 3600 * 1000));
}

/** Mismo día de la semana, `weeks` semanas antes/después (planningWeek conserva la semana). */
export function shiftWeeks(ymd: Ymd, weeks: number): Ymd {
  const d = new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
  d.setDate(d.getDate() + weeks * 7);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export interface WeeklyUiData {
  weekKey: string;
  view: WeeklyView;
  selectedDay: Ymd | null;
  planDay?: Ymd | null;
  history: Tagged<WeeklyPlan>[];
  future: Tagged<WeeklyPlan>[];
}

export const VIEWS: WeeklyView[] = ['today', 'tomorrow', 'week', 'days'];
export const isPlan = (v: unknown): v is WeeklyPlan =>
  !!v &&
  typeof v === 'object' &&
  (v as WeeklyPlan).version === 1 &&
  Array.isArray((v as WeeklyPlan).trucks) &&
  Array.isArray((v as WeeklyPlan).moves) &&
  Array.isArray((v as WeeklyPlan).days);

/** Lee vista, día seleccionado y pilas de deshacer guardados (defensivo; nunca escribe). */
export function loadWeeklyUi(): Pick<WeeklyPlanState, 'view' | 'selectedDay' | 'planDay' | 'history' | 'future' | 'hydratedWeekKey'> {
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

export const initialToday = todayYYYYMMDD();
export const initialWeek = planningWeek(initialToday);

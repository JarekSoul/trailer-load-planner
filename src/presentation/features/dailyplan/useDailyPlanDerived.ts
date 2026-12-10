import { useMemo } from 'react';
import { foldDemandForWeek } from '@presentation/stores/weekly/weeklyModel';
import { surplusPartsFor, weekDemandItems } from '@domain/weekly/WeeklyPlanModel';
import { resolveGmDestination } from '@domain/shipping/GmCodes';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { computeUpcomingDayOrders, upcomingPlanningDays } from '@domain/shipping/EdiPlanning';
import { getPreviousSavedGmPlan, getSavedGmPlan, loadWeeklyPlanFor, resolveStartCounters, changedSinceDownload, rowsToOrders, weeklyDayToOrders } from '@presentation/gateway';
import { type DownloadStatus } from '@presentation/components/weekly/DownloadBadge';
import { formatYmdToIso } from '@presentation/features/dailyplan/dailyPlanHelpers';
import type { LoadPlan } from '@domain/entities';

export interface DailyPlanDerivedInput {
  gmHistoryVersion: number;
  weeklyPlanVersion: unknown;
  gmTodayYmd: string;
  gmTodayIso: string;
  upcomingDefs: ReturnType<typeof upcomingPlanningDays>;
  ediDemandByDate: Record<string, EdiOrder[]>;
  ediTodayOrders: EdiOrder[];
  ediUpcomingDays: Array<{ date: string; orders: EdiOrder[] }>;
  ediOriginalTodayOrders: EdiOrder[];
  activeTodayOrders: EdiOrder[];
  date: string;
  plan: LoadPlan | null;
  skippedDays: Set<string>;
}

/**
 * Datos derivados del Plan del día (hoy, próximos días, planeador semanal, contadores).
 * Son los mismos cálculos de antes, solo que fuera de la pantalla; no guardan nada.
 */
export function useDailyPlanDerived({ gmHistoryVersion, weeklyPlanVersion, gmTodayYmd, gmTodayIso, upcomingDefs, ediDemandByDate, ediTodayOrders, ediUpcomingDays, ediOriginalTodayOrders, activeTodayOrders, date, plan, skippedDays }: DailyPlanDerivedInput) {
  /**
   * Hoy en el planeador semanal: los pedidos de sus camiones. Aunque hoy ya se haya descargado,
   * manda el planeador (se puede seguir moviendo; volver a descargar actualiza los documentos de hoy).
   */
  const weeklyToday = useMemo(() => {
    void gmHistoryVersion;
    void weeklyPlanVersion;
    const weekly = loadWeeklyPlanFor(gmTodayYmd, gmTodayYmd);
    const orders = weekly ? weeklyDayToOrders(weekly, gmTodayYmd) : [];
    if (orders.length === 0) return null;
    return { ymd: gmTodayYmd, iso: gmTodayIso, orders, fromWeekly: true, saved: null };
  }, [gmHistoryVersion, weeklyPlanVersion, gmTodayYmd, gmTodayIso]);

  /**
   * Ronda 6: lo acomodado hoy en el planeador que ya no tiene demanda (el EDI nuevo la bajó o la
   * quitó). Solo aviso: no se quita nada solo.
   */
  const todaySurplus = useMemo(() => {
    void gmHistoryVersion;
    void weeklyPlanVersion;
    const weekly = loadWeeklyPlanFor(gmTodayYmd, gmTodayYmd);
    if (!weekly || Object.keys(ediDemandByDate).length === 0) return [];
    const items = weekDemandItems(foldDemandForWeek(ediDemandByDate, weekly.days));
    return surplusPartsFor(weekly, items, gmTodayYmd);
  }, [gmHistoryVersion, weeklyPlanVersion, gmTodayYmd, ediDemandByDate]);

  /** Pedidos de los camiones del planeador semanal, por día (hoy y próximos) que los tenga */
  const weeklyOrdersByDay = useMemo(() => {
    void gmHistoryVersion;
    void weeklyPlanVersion;
    const out = new Map<string, EdiOrder[]>();
    if (weeklyToday) out.set(weeklyToday.ymd, weeklyToday.orders);
    for (const u of upcomingDefs) {
      const weekly = loadWeeklyPlanFor(u.date, gmTodayYmd);
      if (weekly) out.set(u.date, weeklyDayToOrders(weekly, u.date));
    }
    return out;
  }, [gmHistoryVersion, weeklyPlanVersion, upcomingDefs, gmTodayYmd, weeklyToday]);

  /** Pedidos netos (con sobrantes encadenados) para cada día próximo */
  const upcomingState = useMemo(() => {
    void gmHistoryVersion;
    const savedToday = getSavedGmPlan(gmTodayIso);
    // Lo enviado hoy: plan guardado de hoy > camiones de hoy en el planeador > tablero si es de hoy > EDI de hoy
    const sentToday =
      savedToday && savedToday.rows.length > 0
        ? rowsToOrders(savedToday.rows)
        : weeklyToday
          ? weeklyToday.orders
          : date === gmTodayIso
            ? activeTodayOrders
            : ediTodayOrders;
    const upcomingDays = upcomingDefs.map((u) => ({
      date: u.date,
      includes: u.includes,
      orders: ediUpcomingDays.find((e) => e.date === u.date)?.orders ?? [],
    }));
    const sentByDate: Record<string, EdiOrder[] | undefined> = {};
    for (const u of upcomingDefs) {
      const saved = getSavedGmPlan(formatYmdToIso(u.date));
      if (skippedDays.has(u.date)) sentByDate[u.date] = [];
      else if (saved && saved.rows.length > 0) sentByDate[u.date] = rowsToOrders(saved.rows);
    }
    const destinationKey = (name: string) => resolveGmDestination(name).gmCode;

    return upcomingDefs.map((u, idx) => {
      const iso = formatYmdToIso(u.date);
      const weeklyOrders = weeklyOrdersByDay.get(u.date);
      const net = weeklyOrders ?? computeUpcomingDayOrders({
        originalToday: ediOriginalTodayOrders,
        sentToday,
        upcomingDays,
        sentByDate,
        targetDate: u.date,
        destinationKey,
      });
      const saved = getSavedGmPlan(iso);
      return {
        ymd: u.date,
        iso,
        includes: u.includes,
        isLast: idx === upcomingDefs.length - 1,
        orders: net,
        pieces: net.reduce((acc, o) => acc + o.pieces, 0),
        saved: saved && saved.downloads > 0 ? saved : null,
        skipped: skippedDays.has(u.date),
        fromWeekly: weeklyOrders !== undefined,
      };
    });
  }, [
    gmHistoryVersion,
    weeklyToday,
    weeklyOrdersByDay,
    gmTodayIso,
    upcomingDefs,
    ediUpcomingDays,
    ediOriginalTodayOrders,
    ediTodayOrders,
    activeTodayOrders,
    date,
    skippedDays,
  ]);

  /**
   * Un día anterior (en la misma cadena) con demanda, sin generar ni saltar, bloquea a los siguientes.
   * Los días que vienen del planeador semanal ya traen sus camiones: no se bloquean.
   */
  const blockingDayFor = (ymd: string) =>
    upcomingState.some((d) => d.ymd === ymd && d.fromWeekly)
      ? undefined
      : upcomingState.find((d) => d.ymd < ymd && d.orders.length > 0 && !d.saved && !d.skipped);

  /** Días que pueden venir del planeador: hoy (si tiene camiones y no se ha descargado) y los próximos */
  const weeklyCandidates: Array<{ ymd: string; iso: string; fromWeekly: boolean; saved: unknown }> = weeklyToday
    ? [weeklyToday, ...upcomingState]
    : upcomingState;

  /** Día que toma el botón "Tomar del planeador semanal": el del tablero si viene del planeador, si no el primero */
  const weeklyTarget =
    weeklyCandidates.find((d) => d.fromWeekly && d.iso === date) ??
    weeklyCandidates.find((d) => d.fromWeekly && !d.saved) ??
    weeklyCandidates.find((d) => d.fromWeekly);

  /**
   * Etiqueta informativa del día del tablero: "Descargado <fecha/hora>" y, si el tablero cambió
   * después, aviso para volver a descargar. Nunca bloquea: el tablero se edita siempre (Ronda 4c).
   */
  const boardDownload = useMemo<DownloadStatus | null>(() => {
    void gmHistoryVersion;
    const saved = getSavedGmPlan(date);
    if (!saved || saved.downloads === 0 || saved.rows.length === 0) return null;
    return {
      downloadedAt: saved.downloadedAt,
      downloads: saved.downloads,
      changed: plan !== null && changedSinceDownload({ orders: rowsToOrders(saved.rows) }, activeTodayOrders),
    };
  }, [gmHistoryVersion, date, plan, activeTodayOrders]);

  const gmCounterState = useMemo(() => {
    void gmHistoryVersion;
    return {
      previous: getPreviousSavedGmPlan(gmTodayIso),
      today: { date: gmTodayIso, ...resolveStartCounters(gmTodayIso), saved: getSavedGmPlan(gmTodayIso) },
      upcoming: upcomingDefs.map((u) => {
        const iso = formatYmdToIso(u.date);
        return { date: iso, ...resolveStartCounters(iso), saved: getSavedGmPlan(iso) };
      }),
    };
  }, [gmHistoryVersion, gmTodayIso, upcomingDefs]);

  return { weeklyToday, todaySurplus, weeklyOrdersByDay, upcomingState, blockingDayFor, weeklyTarget, boardDownload, gmCounterState };
}

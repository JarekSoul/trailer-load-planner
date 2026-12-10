import { useEffect, useMemo, useRef } from 'react';
import { AlertTriangle, CalendarRange, ChevronLeft, ChevronRight, Redo2, Undo2 } from 'lucide-react';
import { DayDetail } from '../components/weekly/DayDetail';
import { DayNav } from '../components/weekly/DayNav';
import { WeekGrid } from '../components/weekly/WeekGrid';
import { useWeeklyDownload } from '../components/weekly/useWeeklyDownload';
import { WeeklyTotals } from '../components/weekly/WeeklyTotals';
import { dayLabel, sortRoutes, weekTitle } from '../components/weekly/weekLabels';
import { knownRouteKeys } from '@domain/weekly/WeeklyRoutes';
import { nextShippingDay } from '@domain/weekly/WeekCalendar';
import { loadGmCodeList, loadGmLabelSpecs, readDocDestinationNames } from '@presentation/gateway';
import { useCatalogStore } from '../stores/useCatalogStore';
import { usePlanStore } from '../stores/usePlanStore';
import {
  planViewDay,
  todayViewDay,
  tomorrowViewDay,
  useWeeklyPlanStore,
  type WeeklyView,
} from '../stores/useWeeklyPlanStore';

interface WeeklyPlannerPageProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const VIEWS: Array<{ id: WeeklyView; label: string }> = [
  { id: 'today', label: 'Hoy' },
  { id: 'tomorrow', label: 'Mañana' },
  { id: 'week', label: 'Semana' },
  // Ronda 5: planear la semana día por día (detalle completo de un día con navegación).
  { id: 'days', label: 'Días' },
];

export function WeeklyPlannerPage({ onNotify }: WeeklyPlannerPageProps) {
  const ediDemandByDate = usePlanStore((s) => s.ediDemandByDate);
  const today = useWeeklyPlanStore((s) => s.today);
  const plan = useWeeklyPlanStore((s) => s.plan);
  const items = useWeeklyPlanStore((s) => s.items);
  const downloaded = useWeeklyPlanStore((s) => s.downloaded);
  const view = useWeeklyPlanStore((s) => s.view);
  const selectedDay = useWeeklyPlanStore((s) => s.selectedDay);
  const planDay = useWeeklyPlanStore((s) => s.planDay);
  const boardDestinations = useCatalogStore((s) => s.destinations);
  const weekOffset = useWeeklyPlanStore((s) => s.weekOffset);
  const lastMessage = useWeeklyPlanStore((s) => s.lastMessage);
  const canUndo = useWeeklyPlanStore((s) => s.history.length > 0);
  const canRedo = useWeeklyPlanStore((s) => s.future.length > 0);
  const { init, syncDemand, setTruckCount, addSunday, removeSunday, undo, redo, setView, selectDay, setPlanDay, goToWeek } =
    useWeeklyPlanStore.getState();

  // Ningún día ni semana es de solo lectura (Ronda 4c): todo se edita y se deshace.
  const { downloadDay } = useWeeklyDownload(onNotify);
  const ediMissing = Object.keys(ediDemandByDate).length === 0;

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    syncDemand(ediDemandByDate);
  }, [syncDemand, ediDemandByDate]);

  // onNotify cambia en cada render de App: se guarda en un ref para no repetir avisos.
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;
  useEffect(() => {
    if (!lastMessage) return;
    notifyRef.current('error', lastMessage);
    useWeeklyPlanStore.setState({ lastMessage: null });
  }, [lastMessage]);

  /**
   * Ronda 5: todas las rutas conocidas, haya o no demanda (reglas, destinos GM, Documentación,
   * lista de códigos, Etiquetas, destinos GM del tablero, EDI y camiones guardados).
   */
  const routes = useMemo(
    () =>
      sortRoutes(
        knownRouteKeys({
          docDestinations: readDocDestinationNames(),
          codeList: loadGmCodeList(),
          labelSpecs: loadGmLabelSpecs(),
          boardDestinations: boardDestinations.map((d) => d.name),
          items,
          trucks: plan.trucks,
        }),
      ),
    [items, plan.trucks, boardDestinations],
  );

  const detailDay =
    view === 'today'
      ? todayViewDay({ today, plan })
      : view === 'tomorrow'
        ? tomorrowViewDay({ today, plan })
        : view === 'days'
          ? planViewDay({ today, plan, planDay })
          : selectedDay;

  const hasSunday = plan.days.length > 6;

  const iconBtn =
    'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarRange className="h-5 w-5 text-blue-600" />
            <h2 className="text-lg font-bold text-slate-900">Planeador semanal</h2>
          </div>

          <div role="tablist" aria-label="Vista" className="flex gap-1 rounded-lg bg-slate-100 p-1">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  view === v.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:bg-white/60'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button type="button" aria-label="Semana anterior" onClick={() => goToWeek(weekOffset - 1)} className={iconBtn}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[11rem] text-center text-sm font-semibold text-slate-800">
              {weekTitle(plan.days[0])}
            </span>
            <button
              type="button"
              aria-label="Semana siguiente"
              onClick={() => goToWeek(weekOffset + 1)}
              className={iconBtn}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={hasSunday ? removeSunday : addSunday}
              className={iconBtn}
              title={
                hasSunday
                  ? 'Quita el domingo de esta semana (solo si no tiene camiones ni movimientos)'
                  : 'Carga extraordinaria en domingo: agrega el domingo como 7º día de esta semana'
              }
            >
              {hasSunday ? 'Quitar domingo' : 'Agregar domingo'}
            </button>
            <button type="button" onClick={undo} disabled={!canUndo} className={iconBtn} title="Deshacer">
              <Undo2 className="h-4 w-4" />
              Deshacer
            </button>
            <button type="button" onClick={redo} disabled={!canRedo} className={iconBtn} title="Rehacer">
              <Redo2 className="h-4 w-4" />
              Rehacer
            </button>
          </div>
        </div>

        {ediMissing && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Carga el EDI en Plan del día para ver la demanda
          </div>
        )}
      </section>

      {view === 'week' && (
        <>
          <WeekGrid
            plan={plan}
            items={items}
            routes={routes}
            downloaded={downloaded}
            selectedDay={selectedDay}
            onSetTruckCount={setTruckCount}
            onSelectDay={selectDay}
            onDownloadDay={(day) => void downloadDay(day)}
            today={today}
          />
          <WeeklyTotals plan={plan} items={items} />
        </>
      )}

      {view === 'days' && detailDay && (
        <DayNav plan={plan} items={items} routes={routes} day={detailDay} today={today} onPick={setPlanDay} />
      )}

      {view === 'tomorrow' && !detailDay && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-sm">
          Mañana ({dayLabel(nextShippingDay(today))}) es de otra semana.
          <button
            type="button"
            onClick={() => setView('tomorrow')}
            className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
          >
            Ir a mañana
          </button>
        </div>
      )}

      {detailDay && (
        <DayDetail
          key={detailDay}
          day={detailDay}
          plan={plan}
          items={items}
          routes={routes}
          downloaded={downloaded}
          onNotify={onNotify}
          onDownload={() => void downloadDay(detailDay)}
          todayDay={todayViewDay({ today, plan })}
        />
      )}
    </div>
  );
}

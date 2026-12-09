import { ChevronLeft, ChevronRight } from 'lucide-react';
import { routeDayStatus, type DemandItem, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { dayLabel, isPastDay } from './weekLabels';

/**
 * Vista Días (Ronda 5): navegación entre LUN–SÁB para planear la semana día por día.
 * Cada día dice si le falta algo (tarimas pendientes en alguna ruta). Los días anteriores a
 * hoy llevan una palomita (solo informativo).
 */
export function DayNav({
  plan,
  items,
  routes,
  day,
  today,
  onPick,
}: {
  plan: WeeklyPlan;
  items: DemandItem[];
  routes: string[];
  day: Ymd;
  today: Ymd;
  onPick: (day: Ymd) => void;
}) {
  const idx = plan.days.indexOf(day);
  const prev = idx > 0 ? plan.days[idx - 1] : undefined;
  const next = idx >= 0 && idx < plan.days.length - 1 ? plan.days[idx + 1] : undefined;
  const arrow =
    'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <nav aria-label="Días de la semana" className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
      <button type="button" aria-label="Día anterior" disabled={!prev} onClick={() => prev && onPick(prev)} className={arrow}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      {plan.days.map((d) => {
        const pending = routes.reduce((sum, r) => sum + routeDayStatus(plan, items, d, r).pendingPallets, 0);
        const current = d === day;
        return (
          <button
            key={d}
            type="button"
            aria-current={current ? 'date' : undefined}
            data-pending={pending > 0 ? 'true' : 'false'}
            onClick={() => onPick(d)}
            title={pending > 0 ? `Faltan ${pending} tarimas por acomodar` : 'Sin pendiente'}
            className={`flex min-w-[5rem] flex-1 flex-col items-center rounded-lg border px-2 py-1 text-xs font-bold transition ${
              current ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>
              {dayLabel(d)}
              {isPastDay(d, today) && <span className="ml-1 text-emerald-600">✓</span>}
            </span>
            {pending > 0 ? (
              <span className="text-[10px] font-semibold text-red-700">{`⚠ ${pending} tar`}</span>
            ) : (
              <span className="text-[10px] font-medium text-emerald-700">OK</span>
            )}
          </button>
        );
      })}
      <button type="button" aria-label="Día siguiente" disabled={!next} onClick={() => next && onPick(next)} className={arrow}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}

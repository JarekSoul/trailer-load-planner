import { isLooseLoad } from '@domain/shipping/GmShippingRules';
import { routeDayStatus, truckOccupancy, truckPallets, type DemandItem, type RouteDayStatus, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { weeklyDayToOrders, type DownloadedDay } from '@presentation/gateway';
import { dayDownloadStatus } from '../../stores/useWeeklyPlanStore';
import { DownloadBadge } from './DownloadBadge';
import { TruckCountStepper } from './TruckCountStepper';
import { ALREADY_SENT, dayLabel, isFedexRoute, isPastDay, palletsSentText, routeLabel } from './weekLabels';

interface WeekGridProps {
  plan: WeeklyPlan;
  items: DemandItem[];
  routes: string[];
  /** Días con Plan del Día GM descargado: solo etiqueta informativa (ningún día se bloquea). */
  downloaded?: Map<Ymd, DownloadedDay>;
  selectedDay: Ymd | null;
  onSetTruckCount: (day: Ymd, routeKey: string, n: number) => void;
  onSelectDay: (day: Ymd) => void;
  /** Descarga (o vuelve a descargar) el Plan del Día GM de ese día = documentos de ese día. */
  onDownloadDay?: (day: Ymd) => void;
  /** Hoy del planeador: las celdas con carga de días anteriores llevan "✓ Ya enviada". */
  today?: Ymd;
}

const EPS = 1e-9;
const fmt = (n: number) => n.toLocaleString('es-MX');

/** % cubierto: piezas acomodadas (sin pasarse de la demanda) / demanda. null si no hay demanda. */
function coveredPct(demand: number, planned: number): number | null {
  if (demand <= 0) return null;
  return Math.round((Math.min(planned, demand) / demand) * 100);
}

function Badge({ tone, children }: { tone: 'red' | 'amber' | 'blue'; children: string }) {
  const cls = {
    red: 'border-red-200 bg-red-50 text-red-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    blue: 'border-blue-200 bg-blue-50 text-blue-700',
  }[tone];
  return <span className={`rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

function CoverBar({ pct }: { pct: number | null }) {
  if (pct === null) return null;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200" title={`${pct} % cubierto`}>
      {/* Regla de color global: rojo = pendiente, verde = 100 % */}
      <div
        data-testid="cover-bar-fill"
        className={`h-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-red-500'}`}
        style={{ width: `${Math.min(100, pct)}%` }}
      />
    </div>
  );
}

function TruckCell({
  plan,
  status,
  label,
  shipped,
  onChange,
}: {
  plan: WeeklyPlan;
  status: RouteDayStatus;
  label: string;
  /** Día anterior a hoy: "✓ Ya enviada" si hay carga (solo informativo). */
  shipped: boolean;
  onChange: (n: number) => void;
}) {
  const overloaded =
    plan.trucks.some((t) => t.day === status.day && t.routeKey === status.routeKey && truckOccupancy(t) > 1 + EPS);
  // Carga suelta (Springhill / Factory Zero): sin capacidad; se cuenta el No. de pallets enviados.
  const loose = isLooseLoad(status.routeKey);
  const sent = loose
    ? plan.trucks.filter((t) => t.day === status.day && t.routeKey === status.routeKey).reduce((s, t) => s + truckPallets(t), 0)
    : 0;

  const hasLoad = plan.trucks.some((t) => t.day === status.day && t.routeKey === status.routeKey && t.lines.length > 0);

  return (
    <div className="flex min-w-[8.5rem] flex-col gap-1.5">
      <TruckCountStepper value={status.trucks} label={label} onChange={onChange} />
      {shipped && hasLoad && (
        <span className="text-[11px] font-semibold text-emerald-700">{ALREADY_SENT}</span>
      )}
      <CoverBar pct={coveredPct(status.demandPieces, status.plannedPieces)} />
      {loose && status.trucks > 0 && (
        <span data-testid="pallets-sent" className="text-[11px] font-semibold tabular-nums text-slate-600">
          {palletsSentText(sent)}
        </span>
      )}
      <div className="flex flex-wrap gap-1">
        {status.pendingPallets > 0 && <Badge tone="red">{`⚠ ${status.pendingPallets} tar`}</Badge>}
        {overloaded && <Badge tone="red">Sobrecupo</Badge>}
        {status.surplusPieces > 0 && <Badge tone="amber">{`Sobra ${fmt(status.surplusPieces)} pzs`}</Badge>}
        {status.late && <Badge tone="amber">Retraso</Badge>}
        {status.extraPallets > 0 && <Badge tone="blue">{`+${status.extraPallets} tar extra`}</Badge>}
      </div>
    </div>
  );
}

/** "⬇ Descargar" el Plan del Día GM de un día. */
export function DownloadDayButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Descargar plan del ${label}`}
      title={disabled ? 'Sin camiones con carga' : `Descargar el Plan del Día GM del ${label}`}
      disabled={disabled}
      onClick={onClick}
      className="mt-1 inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
    >
      ⬇ Descargar
    </button>
  );
}

export function WeekGrid({
  plan,
  items,
  routes,
  downloaded,
  selectedDay,
  onSetTruckCount,
  onSelectDay,
  onDownloadDay,
  today,
}: WeekGridProps) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2">Día</th>
            {routes.map((r) => (
              <th key={r} className="px-3 py-2">
                {routeLabel(r)}
                {isFedexRoute(r) && <span className="ml-1 font-normal normal-case text-slate-400">(FedEx)</span>}
              </th>
            ))}
            <th className="px-3 py-2 text-right">Cubierto</th>
          </tr>
        </thead>
        <tbody>
          {plan.days.map((day) => {
            const label = dayLabel(day);
            const statuses = routes.map((r) => routeDayStatus(plan, items, day, r));
            let demand = 0;
            let covered = 0;
            statuses.forEach((s) => {
              demand += s.demandPieces;
              covered += Math.min(s.plannedPieces, s.demandPieces);
            });
            const dayPct = coveredPct(demand, covered);
            const download = downloaded ? dayDownloadStatus({ plan, downloaded }, day) : null;
            return (
              <tr
                key={day}
                className={`border-b border-slate-100 align-top last:border-0 ${
                  selectedDay === day ? 'ring-2 ring-inset ring-blue-300' : ''
                }`}
              >
                <th scope="row" className="px-3 py-2.5 text-left">
                  <button
                    type="button"
                    onClick={() => onSelectDay(day)}
                    className="rounded-md text-sm font-bold text-slate-900 hover:text-blue-700 hover:underline"
                  >
                    {label}
                  </button>
                  {download && (
                    <div className="mt-0.5">
                      <DownloadBadge status={download} compact />
                    </div>
                  )}
                  {onDownloadDay && (
                    <DownloadDayButton
                      label={label}
                      disabled={weeklyDayToOrders(plan, day).length === 0}
                      onClick={() => onDownloadDay(day)}
                    />
                  )}
                </th>
                {statuses.map((s) => (
                  <td key={s.routeKey} data-testid={`cell-${day}-${s.routeKey}`} className="px-3 py-2.5">
                    <TruckCell
                      plan={plan}
                      status={s}
                      label={`${routeLabel(s.routeKey)} ${label}`}
                      shipped={!!today && isPastDay(day, today)}
                      onChange={(n) => onSetTruckCount(day, s.routeKey, n)}
                    />
                  </td>
                ))}
                <td className="px-3 py-2.5 text-right text-sm font-bold tabular-nums text-slate-700">
                  {dayPct === null ? '—' : `${dayPct} %`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {routes.length === 0 && (
        <p className="px-4 py-6 text-center text-sm text-slate-500">Sin demanda ni camiones esta semana.</p>
      )}
    </div>
  );
}

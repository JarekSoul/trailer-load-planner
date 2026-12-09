import { isLooseLoad } from '@domain/shipping/GmShippingRules';
import { weekTotals, type DemandItem, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { isFedexRoute, palletsSentText, routeLabel, sortRoutes } from './weekLabels';

interface WeeklyTotalsProps {
  plan: WeeklyPlan;
  items: DemandItem[];
}

const fmt = (n: number) => n.toLocaleString('es-MX');

export function WeeklyTotals({ plan, items }: WeeklyTotalsProps) {
  const totals = weekTotals(plan, items);
  const order = sortRoutes(totals.map((t) => t.routeKey));
  const rows = order.map((r) => totals.find((t) => t.routeKey === r)!);

  return (
    <section data-testid="weekly-totals" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-bold text-slate-900">Totales de la semana</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">Sin demanda esta semana.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Ruta</th>
                <th className="py-2 pr-3 text-right">Demanda</th>
                <th className="py-2 pr-3 text-right">Acomodado</th>
                <th className="py-2 pr-3 text-right">Pendiente</th>
                <th className="py-2 pr-3 text-right">Extra</th>
                <th className="py-2 text-right">Camiones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.routeKey} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-3 font-medium text-slate-900">
                    {routeLabel(t.routeKey)}
                    {isFedexRoute(t.routeKey) && <span className="ml-1 text-xs font-normal text-slate-400">(FedEx)</span>}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{fmt(t.demandPieces)} pzs</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {`${fmt(t.plannedPieces)} pzs`}
                    {t.surplusPieces > 0 && (
                      <span className="ml-1.5 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                        {`sobra ${fmt(t.surplusPieces)} pzs`}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    <span className={t.pendingPallets > 0 ? 'font-semibold text-red-700' : ''}>
                      {`${fmt(t.pendingPallets)} tar`}
                    </span>
                  </td>
                  <td className={`py-2 pr-3 text-right tabular-nums ${t.extraPallets > 0 ? 'text-blue-700' : ''}`}>
                    {`${fmt(t.extraPallets)} tar`}
                  </td>
                  <td className="py-2 text-right">
                    {/* Carga suelta (sin capacidad conocida): camiones sin %, se cuentan pallets. */}
                    {isLooseLoad(t.routeKey) && (
                      <span data-testid="pallets-sent" className="mr-1.5 text-xs font-semibold tabular-nums text-slate-600">
                        {palletsSentText(t.loadedPallets)}
                      </span>
                    )}
                    {t.trucksMissing > 0 ? (
                      <span className="rounded-md bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                        {`Faltan ${t.trucksMissing} ${t.trucksMissing === 1 ? 'camión' : 'camiones'}`}
                      </span>
                    ) : (
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                        Completo
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

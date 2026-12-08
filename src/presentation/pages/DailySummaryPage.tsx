/**
 * DailySummaryPage — "Resumen del día"
 * Resumen por destino del Plan del Día GM guardado: partes, códigos, piezas,
 * tarimas, precios, KG neto/bruto, código de destino, consecutivos y trailers.
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, ClipboardList, FileSpreadsheet, MapPin, Printer, Truck } from 'lucide-react';
import {
  buildGmDailySummary,
  exportGmDailySummaryWorkbookBlob,
  describeShippingRule,
  expectedTrucksOn,
  getShippingRule,
  loadGmCodeList,
  loadGmPlanHistory,
  upcomingPlanningDays,
  todayYYYYMMDD,
  type SummaryTotals,
} from '@infrastructure/index';
import { findAsnDestination, loadAsnDestinations } from '@infrastructure/edi/AsnDestinations';
import { findCum, loadDelfor830, setCumManual } from '@infrastructure/edi/Delfor830';
import { downloadBlob } from '../hooks/useExcelImport';
import { useCatalogStore } from '../stores/useCatalogStore';

interface Props {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const toIso = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

const fmtInt = (n: number) => n.toLocaleString('es-MX');
const fmtNum = (n: number) =>
  n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtMoney = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtPrice = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

function dateLabel(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  });
}

/** Valor con marca de "parcial" cuando faltan datos en algunas líneas */
function Partial({ value, missing }: { value: string; missing: number }) {
  if (missing === 0) return <>{value}</>;
  return (
    <span title={`Total parcial: ${missing} línea(s) sin dato`} className="text-amber-700">
      {value}*
    </span>
  );
}

/** Acumulado enviado de la parte: lo toma del EDI y se puede corregir a mano. */
function CumCell({ gmDestination, partCode, date }: { gmDestination: string; partCode: string; date: string }) {
  const plants = useMemo(() => {
    const cfg = findAsnDestination(loadAsnDestinations(), gmDestination);
    return cfg ? [cfg.plantCode, ...cfg.altPlants].filter(Boolean) : [];
  }, [gmDestination]);
  const [cum, setCum] = useState(() => findCum(loadDelfor830(), plants, partCode));
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (cum ? String(cum.qty) : '');
  const commit = () => {
    const n = Number(String(draft ?? '').replace(/,/g, '').trim());
    if (draft !== null && draft.trim() !== '' && Number.isFinite(n) && n >= 0) {
      setCumManual(plants, partCode, Math.round(n), date);
      setCum(findCum(loadDelfor830(), plants, partCode));
    }
    setDraft(null);
  };
  if (plants.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <input
      inputMode="numeric"
      aria-label={`Acumulado ${gmDestination} ${partCode}`}
      title={cum?.date ? `Acumulado del EDI al ${cum.date} (editable)` : 'Sin acumulado del EDI: captúralo o importa el EDI del día'}
      placeholder="—"
      value={shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(null);
      }}
      className={`w-24 rounded border px-1.5 py-0.5 text-right tabular-nums ${cum ? 'border-slate-200' : 'border-amber-300 bg-amber-50'}`}
    />
  );
}

function Kpi({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-lg font-bold tabular-nums text-slate-900">{children}</p>
    </div>
  );
}

function TotalsKpis({ t }: { t: SummaryTotals }) {
  return (
    <>
      <Kpi label="Trailers">{fmtInt(t.trailers)}</Kpi>
      <Kpi label="Tarimas">
        <Partial value={fmtInt(t.pallets)} missing={t.missingPallets} />
      </Kpi>
      <Kpi label="Piezas">{fmtInt(t.pieces)}</Kpi>
      <Kpi label="Importe">
        <Partial value={fmtMoney(t.amount)} missing={t.missingPrice} />
      </Kpi>
      <Kpi label="KG Neto">
        <Partial value={fmtNum(t.netKg)} missing={t.missingNetKg} />
      </Kpi>
      <Kpi label="KG Bruto">
        <Partial value={fmtNum(t.grossKg)} missing={t.missingGrossKg} />
      </Kpi>
    </>
  );
}

/** Regla de embarque del destino + aviso si los camiones no cuadran con lo esperado (SLP). */
function ShippingRuleNote({
  gmDestination,
  date,
  trailers,
}: {
  gmDestination: string;
  date: string;
  trailers: number;
}) {
  const rule = getShippingRule(gmDestination);
  if (!rule) return null;
  const expected = expectedTrucksOn(gmDestination, date);
  return (
    <p className="mt-0.5 text-[11px] text-slate-500">
      {describeShippingRule(rule)}
      {rule.notes?.length ? ` · ${rule.notes.join(' · ')}` : ''}
      {expected !== undefined && (
        <span className={trailers === expected ? 'text-emerald-700' : 'font-semibold text-amber-700'}>
          {' '}
          · Esperados {expected} camión(es) este día, plan trae {trailers}
        </span>
      )}
    </p>
  );
}

export function DailySummaryPage({ onNotify }: Props) {
  const parts = useCatalogStore((s) => s.parts);
  const history = useMemo(() => loadGmPlanHistory(), []);
  const savedDates = useMemo(
    () =>
      Object.values(history)
        .filter((p) => p.downloads > 0 && p.rows.length > 0)
        .map((p) => p.date)
        .sort()
        .reverse(),
    [history],
  );

  const todayIso = toIso(todayYYYYMMDD());
  const upcomingIsos = upcomingPlanningDays(todayYYYYMMDD()).map((u) => toIso(u.date));
  const previousIso = savedDates.find((d) => d < todayIso) ?? null;

  const [date, setDate] = useState<string>(() =>
    savedDates.includes(todayIso) ? todayIso : (savedDates[0] ?? todayIso),
  );

  const summary = useMemo(() => {
    const plan = history[date];
    if (!plan || plan.rows.length === 0) return null;
    const catalogPiecesPerPallet = Object.fromEntries(
      parts
        .filter((p) => p.fillRule.palletsPerFullTrailer > 0)
        .map((p) => [p.code, p.fillRule.piecesPerFullTrailer / p.fillRule.palletsPerFullTrailer]),
    );
    return buildGmDailySummary({
      date,
      rows: plan.rows,
      gmCodes: loadGmCodeList(),
      catalogPiecesPerPallet,
    });
  }, [date, history, parts]);

  const handleExport = async () => {
    if (!summary) return;
    try {
      const blob = await exportGmDailySummaryWorkbookBlob(summary);
      downloadBlob(blob, `resumen_del_dia_${summary.date}.xlsx`);
      onNotify('success', `Resumen del ${summary.date} descargado.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al exportar el resumen.');
    }
  };

  const chips: Array<{ label: string; iso: string | null }> = [
    { label: 'Día anterior', iso: previousIso },
    { label: 'Hoy', iso: todayIso },
    ...upcomingIsos.map((iso) => {
      const w = new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long' });
      return { label: w.charAt(0).toUpperCase() + w.slice(1), iso };
    }),
  ];

  return (
    <div className="space-y-5">
      {/* Selector de día */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <ClipboardList className="h-5 w-5 text-indigo-600" />
            Resumen del día
          </h2>
          <p className="text-xs text-slate-500">
            Sale del Plan del Día GM guardado (el último que descargaste para esa fecha).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {chips.map(({ label, iso }) => {
            const available = iso !== null && savedDates.includes(iso);
            return (
              <button
                key={label}
                type="button"
                disabled={!available}
                onClick={() => iso && setDate(iso)}
                title={available ? dateLabel(iso!) : 'Aún no hay plan guardado para ese día'}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  iso === date
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                } disabled:cursor-not-allowed disabled:opacity-40`}
              >
                {label}
              </button>
            );
          })}
          {savedDates.length > 0 && (
            <select
              aria-label="Fecha del resumen"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
            >
              {!savedDates.includes(date) && <option value={date}>{date}</option>}
              {savedDates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={!summary}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Excel
          </button>
          <button
            type="button"
            disabled={!summary}
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir
          </button>
        </div>
      </div>

      {!summary ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          No hay plan guardado para el {dateLabel(date)}. Genera el Plan del Día GM en la pestaña
          “Plan del día” y aquí aparece el resumen.
        </div>
      ) : (
        <>
          <div>
            <p className="mb-2 text-sm font-semibold capitalize text-slate-700">
              {dateLabel(summary.date)} · {summary.destinations.length} destino(s)
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <TotalsKpis t={summary.totals} />
            </div>
          </div>

          {summary.partsMissingData.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <span>
                Faltan precio, KG o piezas por tarima en la lista de códigos CS PZ LZMX para:{' '}
                <strong>{summary.partsMissingData.join(', ')}</strong>. Los totales con * son
                parciales.
              </span>
            </div>
          )}

          {summary.destinations.map((d) => (
            <section
              key={d.gmDestination}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
            >
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                    <MapPin className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">
                      {d.realDestination}{' '}
                      <span className="text-xs font-semibold text-slate-500">
                        · Código destino: {d.gmDestination}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {d.customer} · {d.customerCode} · {d.country}
                    </p>
                    <ShippingRuleNote gmDestination={d.gmDestination} date={summary.date} trailers={d.totals.trailers} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                    <Truck className="h-4 w-4 text-slate-500" />
                    {d.totals.trailers > 0
                      ? `${d.totals.trailers} trailer(s)`
                      : 'Comparte trailer'}
                  </span>
                  <span className="text-slate-600">
                    Consecutivos:{' '}
                    <strong className="font-mono text-slate-900">{d.invoices.join(', ')}</strong>
                  </span>
                </div>
              </header>

              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="bg-white text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2">No. Parte</th>
                      <th className="px-3 py-2">EAS</th>
                      <th className="px-3 py-2">Lizhong</th>
                      <th className="px-3 py-2 text-right">Piezas</th>
                      <th className="px-3 py-2 text-right">Pzs/Tarima</th>
                      <th className="px-3 py-2 text-right">Tarimas</th>
                      <th className="px-3 py-2 text-right">Precio</th>
                      <th className="px-3 py-2 text-right">Importe</th>
                      <th className="px-3 py-2 text-right">KG Neto</th>
                      <th className="px-3 py-2 text-right">KG Bruto</th>
                      <th className="px-3 py-2 text-right" title="Acumulado enviado según el EDI (editable)">Acumulado</th>
                      <th className="px-3 py-2">Consecutivo</th>
                      <th className="px-3 py-2 text-right">Trailer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {d.lines.map((l, i) => (
                      <tr key={`${l.partCode}-${l.invoiceNo}-${i}`} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 font-semibold text-slate-900" title={l.description}>
                          {l.partCode}
                        </td>
                        <td className="px-3 py-1.5 text-slate-600">{l.easCode || '—'}</td>
                        <td className="px-3 py-1.5 text-slate-600">{l.lizhongCode || '—'}</td>
                        <td className="px-3 py-1.5 text-right">{fmtInt(l.pieces)}</td>
                        <td className="px-3 py-1.5 text-right text-slate-500">
                          {l.piecesPerPallet ? fmtInt(Math.round(l.piecesPerPallet)) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {l.pallets !== null ? fmtInt(l.pallets) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right text-slate-500">
                          {l.unitPrice !== null ? fmtPrice(l.unitPrice) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {l.amount !== null ? fmtMoney(l.amount) : '—'}
                        </td>
                        <td
                          className="px-3 py-1.5 text-right"
                          title={l.netKgPerPallet !== null ? `${fmtNum(l.netKgPerPallet)} kg neto por pallet` : 'Sin peso neto en la lista de códigos'}
                        >
                          {l.netKg !== null ? fmtNum(l.netKg) : '—'}
                        </td>
                        <td
                          className="px-3 py-1.5 text-right"
                          title={l.grossKgPerPallet !== null ? `${fmtNum(l.grossKgPerPallet)} kg bruto por pallet` : 'Sin peso bruto en la lista de códigos'}
                        >
                          {l.grossKg !== null ? fmtNum(l.grossKg) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <CumCell gmDestination={d.gmDestination} partCode={l.partCode} date={summary.date} />
                        </td>
                        <td className="px-3 py-1.5 font-mono">{l.invoiceNo}</td>
                        <td className="px-3 py-1.5 text-right">{l.trailerQty || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 font-semibold tabular-nums text-slate-900">
                    <tr>
                      <td className="px-3 py-2" colSpan={3}>
                        Total {d.realDestination}
                      </td>
                      <td className="px-3 py-2 text-right">{fmtInt(d.totals.pieces)}</td>
                      <td />
                      <td className="px-3 py-2 text-right">
                        <Partial value={fmtInt(d.totals.pallets)} missing={d.totals.missingPallets} />
                      </td>
                      <td />
                      <td className="px-3 py-2 text-right">
                        <Partial value={fmtMoney(d.totals.amount)} missing={d.totals.missingPrice} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Partial value={fmtNum(d.totals.netKg)} missing={d.totals.missingNetKg} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Partial value={fmtNum(d.totals.grossKg)} missing={d.totals.missingGrossKg} />
                      </td>
                      <td />
                      <td />
                      <td className="px-3 py-2 text-right">{d.totals.trailers || ''}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { describeShippingRule, expectedTrucksOn, getShippingRule } from '@domain/shipping/GmShippingRules';
import { type SummaryTotals } from '@domain/shipping/GmDailySummary';
import { findAsnDestination } from '@domain/shipping/AsnDestinations';
import { loadAsnDestinations } from '@infrastructure/edi/AsnDestinations';
import { findCum } from '@domain/shipping/Delfor830';
import { loadDelfor830, setCumManual } from '@infrastructure/edi/Delfor830';
import { fmtInt, fmtNum, fmtMoney } from '@presentation/features/summary/summaryFormat';

export function Partial({ value, missing }: { value: string; missing: number }) {
  if (missing === 0) return <>{value}</>;
  return (
    <span title={`Total parcial: ${missing} línea(s) sin dato`} className="text-amber-700">
      {value}*
    </span>
  );
}

/** Acumulado enviado de la parte: lo toma del EDI y se puede corregir a mano. */
export function CumCell({ gmDestination, partCode, date }: { gmDestination: string; partCode: string; date: string }) {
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

export function Kpi({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-lg font-bold tabular-nums text-slate-900">{children}</p>
    </div>
  );
}

export function TotalsKpis({ t }: { t: SummaryTotals }) {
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
export function ShippingRuleNote({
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

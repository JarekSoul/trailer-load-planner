/**
 * GmCountersPanel
 * Seguimiento de consecutivos (Col. K) del Plan del Día GM:
 * Día anterior (guardado, solo lectura) · Hoy · Mañana (editables a mano).
 */

import { useEffect, useState } from 'react';
import { Download, History, Lock, Pencil } from 'lucide-react';
import type { CounterSource, SavedGmPlan } from '@infrastructure/index';
import {
  formatInvoiceNumber,
  getEndCounters,
  GM_PREFIXES,
  type GmInvoiceCounters,
} from '@infrastructure/index';

const PREFIX_LABELS: Record<(typeof GM_PREFIXES)[number], string> = {
  GMS: 'Silao',
  GMP: 'SLP',
  GMM: 'Ramos',
  GMU: 'USA',
};

function formatDateLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('es-MX', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

function formatTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "24" o "24–25" según cuántos consecutivos usó el plan. */
function usedRange(plan: SavedGmPlan, prefix: (typeof GM_PREFIXES)[number]): string {
  const used = plan.usedCounters[prefix];
  const start = plan.startCounters[prefix];
  if (used <= 0) return '—';
  if (used === 1) return String(start);
  return `${start}–${start + used - 1}`;
}

const SOURCE_TEXT: Record<CounterSource, string> = {
  saved: 'Congelado (ya descargado)',
  manual: 'Fijado a mano',
  'previous-day': 'Siguen del día anterior',
  default: 'Sin historial: captura el inicio',
};

/** Input numérico que permite borrar y re-escribir sin brincar a 1 mientras tecleas. */
function CounterInput({
  value,
  label,
  onCommit,
}: {
  value: number;
  label: string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      type="number"
      min={1}
      aria-label={label}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Math.floor(Number(e.target.value));
        if (e.target.value !== '' && Number.isFinite(n) && n >= 1 && n !== value) onCommit(n);
      }}
      onBlur={() => setDraft(String(value))}
      className="w-16 rounded border border-indigo-200 bg-white px-2 py-1 text-xs font-semibold"
    />
  );
}

interface DayCardProps {
  title: string;
  date: string;
  counters: GmInvoiceCounters;
  source: CounterSource;
  saved: SavedGmPlan | null;
  onChangeCounter: (prefix: (typeof GM_PREFIXES)[number], value: number) => void;
  onRedownload: (plan: SavedGmPlan) => void;
}

function DayCard({
  title,
  date,
  counters,
  source,
  saved,
  onChangeCounter,
  onRedownload,
}: DayCardProps) {
  const downloaded = saved && saved.downloads > 0;
  return (
    <div className="rounded-lg border border-indigo-200 bg-white p-3" data-testid={`gm-day-${title}`}>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-indigo-900">{title}</p>
          <p className="text-xs text-slate-500">{formatDateLabel(date)}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            source === 'manual'
              ? 'bg-amber-100 text-amber-800'
              : source === 'saved'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-slate-100 text-slate-600'
          }`}
        >
          {source === 'manual' ? <Pencil className="h-3 w-3" /> : source === 'saved' ? <Lock className="h-3 w-3" /> : null}
          {SOURCE_TEXT[source]}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {GM_PREFIXES.map((p) => (
          <label key={p} className="flex items-center justify-between gap-1 text-xs text-indigo-900">
            <span title={formatInvoiceNumber(p, date, counters[p])}>
              {PREFIX_LABELS[p]} <span className="text-slate-400">({p})</span>
            </span>
            <CounterInput
              label={`${title} ${p}`}
              value={counters[p]}
              onCommit={(v) => onChangeCounter(p, v)}
            />
          </label>
        ))}
      </div>

      {downloaded && saved && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
          <span>
            Usó: {GM_PREFIXES.map((p) => `${p} ${usedRange(saved, p)}`).join(' · ')}
            <br />
            Descargado {formatTime(saved.downloadedAt)} ({saved.downloads}×)
          </span>
          <button
            type="button"
            onClick={() => onRedownload(saved)}
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3 w-3" />
            Bajar guardado
          </button>
        </div>
      )}
      {saved?.pendingRegenerate && (
        <p className="mt-1 text-[11px] font-medium text-amber-700">
          Cambiaste los consecutivos: vuelve a generar el plan para actualizar el archivo.
        </p>
      )}
    </div>
  );
}

interface DayState {
  date: string;
  counters: GmInvoiceCounters;
  source: CounterSource;
  saved: SavedGmPlan | null;
}

/** "Sábado 28" a partir de "YYYY-MM-DD" */
function upcomingDayTitle(iso: string): string {
  const label = new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

interface GmCountersPanelProps {
  previous: SavedGmPlan | null;
  today: DayState;
  /** Próximos días a planear (viernes → sábado y lunes) */
  upcoming: DayState[];
  onChangeCounters: (date: string, counters: GmInvoiceCounters) => void;
  onRedownload: (plan: SavedGmPlan) => void;
}

export function GmCountersPanel({
  previous,
  today,
  upcoming,
  onChangeCounters,
  onRedownload,
}: GmCountersPanelProps) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-indigo-900">
        Consecutivos (Col. K) — se guardan con cada descarga y siguen día con día
      </p>
      <div
        className={`grid gap-3 md:grid-cols-2 ${upcoming.length > 1 ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}
      >
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="gm-day-anterior">
          <div className="mb-2 flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-slate-500" />
            <p className="text-xs font-bold uppercase tracking-wide text-slate-700">Día anterior</p>
          </div>
          {previous ? (
            <>
              <p className="mb-1.5 text-xs text-slate-500">{formatDateLabel(previous.date)}</p>
              <div className="grid grid-cols-2 gap-1 text-xs text-slate-700">
                {GM_PREFIXES.map((p) => (
                  <span key={p}>
                    {PREFIX_LABELS[p]}: <strong>{usedRange(previous, p)}</strong>
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                Siguientes: {GM_PREFIXES.map((p) => `${p} ${getEndCounters(previous)[p]}`).join(' · ')}
              </p>
              {previous.downloads > 0 && (
                <button
                  type="button"
                  onClick={() => onRedownload(previous)}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Download className="h-3 w-3" />
                  Bajar plan guardado
                </button>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Aún no hay plan guardado. El primero que descargues será la base.
            </p>
          )}
        </div>

        <DayCard
          title="Hoy"
          {...today}
          onChangeCounter={(p, v) => onChangeCounters(today.date, { ...today.counters, [p]: v })}
          onRedownload={onRedownload}
        />
        {upcoming.map((day) => (
          <DayCard
            key={day.date}
            title={upcomingDayTitle(day.date)}
            {...day}
            onChangeCounter={(p, v) => onChangeCounters(day.date, { ...day.counters, [p]: v })}
            onRedownload={onRedownload}
          />
        ))}
      </div>
    </div>
  );
}

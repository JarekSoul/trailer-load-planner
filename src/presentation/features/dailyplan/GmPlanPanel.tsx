import { CalendarPlus, Database, Download, FileSpreadsheet, FileText, History, Upload } from 'lucide-react';
import { GmCountersPanel } from '@presentation/components/shared/GmCountersPanel';
import { type GmInvoiceCounters, type SavedGmPlan } from '@presentation/gateway';
import { dayName, formatYmdToIso } from './dailyPlanHelpers';
import { type useDailyPlanDerived } from './useDailyPlanDerived';

type Derived = ReturnType<typeof useDailyPlanDerived>;

interface GmPlanPanelProps {
  gmCodesCount: number;
  ediTodayCount: number;
  hasTemplate: boolean;
  auditCount: number;
  upcomingState: Derived['upcomingState'];
  todaySurplus: Derived['todaySurplus'];
  gmCounterState: Derived['gmCounterState'];
  blockingDayFor: Derived['blockingDayFor'];
  onUploadGmCodes: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onUploadTemplate: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onToggleAuditLog: () => void;
  onOpenEdiImport?: () => void;
  onChangeCounters: (date: string, counters: GmInvoiceCounters) => void;
  onRedownload: (plan: SavedGmPlan) => void;
  /** 'today' o el YYYYMMDD de un día próximo */
  onGenerate: (target: 'today' | string) => void;
  onToggleSkipped: (ymd: string, skipped: boolean) => void;
}

/** Panel GM: carga de lista de códigos y template, consecutivos y botones de generar el Plan del Día. */
export function GmPlanPanel({
  gmCodesCount, ediTodayCount, hasTemplate, auditCount, upcomingState, todaySurplus, gmCounterState,
  blockingDayFor, onUploadGmCodes, onUploadTemplate, onToggleAuditLog, onOpenEdiImport,
  onChangeCounters, onRedownload, onGenerate, onToggleSkipped,
}: GmPlanPanelProps) {
  return (
  <div className="no-print rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-bold text-indigo-950">
          <FileSpreadsheet className="h-4 w-4 text-indigo-600" />
          Generación automática Plan del Día GM (EDI + CS PZ LZMX)
        </h3>
        <p className="text-xs text-indigo-800/80">
          Base cargada: <strong>{gmCodesCount}</strong> códigos GM · EDI hoy:{' '}
          <strong>{ediTodayCount}</strong>
          {upcomingState.map((d) => (
            <span key={d.ymd}>
              {' '}
              · {dayName(d.iso)}: <strong>{d.orders.length}</strong>
            </span>
          ))}
        </p>
        {todaySurplus.length > 0 && (
          <p
            role="status"
            className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900"
          >
            <strong>Sobra hoy</strong> (acomodado sin demanda en el EDI de hoy):{' '}
            {todaySurplus
              .map((s) => `${s.gmDestination} ${s.partCode}: ${s.pieces.toLocaleString('es-MX')} pzs`)
              .join(' · ')}
            . No se quitó nada; ajústalo a mano si ya no se envía.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-50">
          <Database className="h-3.5 w-3.5" />
          Cargar lista de códigos (.csv/.xlsx)
          <input
            type="file"
            accept=".csv,.xlsx,.xlsm"
            onChange={onUploadGmCodes}
            className="hidden"
          />
        </label>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50">
          <Upload className="h-3.5 w-3.5" />
          {hasTemplate ? 'Template Plan ✓' : 'Cargar Template (.xlsx)'}
          <input
            type="file"
            accept=".xlsx,.xlsm"
            onChange={onUploadTemplate}
            className="hidden"
          />
        </label>

        <button
          type="button"
          onClick={onToggleAuditLog}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <History className="h-3.5 w-3.5" />
          Bitácora ({auditCount})
        </button>

        {onOpenEdiImport && (
          <button
            type="button"
            onClick={onOpenEdiImport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50"
          >
            <FileText className="h-3.5 w-3.5" />
            Subir archivos EDI
          </button>
        )}
      </div>
    </div>

    <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-indigo-200/70 pt-3">
      <div className="w-full">
        <GmCountersPanel
          previous={gmCounterState.previous}
          today={gmCounterState.today}
          upcoming={gmCounterState.upcoming}
          onChangeCounters={onChangeCounters}
          onRedownload={onRedownload}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onGenerate('today')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          <Download className="h-3.5 w-3.5" />
          Generar Plan del Día (Hoy)
        </button>
        {upcomingState.map((d) => {
          const blocking = blockingDayFor(d.ymd);
          const noDemand = d.orders.length === 0;
          const disabled = Boolean(blocking) || noDemand || d.skipped;
          return (
            <div key={d.ymd} className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onGenerate(d.ymd)}
                title={
                  blocking
                    ? `Primero genera el ${dayName(blocking.iso)} o márcalo como "no se embarca"`
                    : noDemand
                      ? 'Sin demanda ni sobrantes para ese día'
                      : d.includes.length > 1
                        ? `Incluye demanda de: ${d.includes.map((x) => dayName(formatYmdToIso(x))).join(' + ')}`
                        : undefined
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                {d.saved ? 'Regenerar' : 'Adelantar'} Plan {dayName(d.iso)}
                <span className="font-normal text-indigo-600">
                  {noDemand ? '(sin demanda)' : `(${d.pieces.toLocaleString('es-MX')} pzs)`}
                </span>
              </button>
              {!d.isLast && !d.saved && (
                <label className="inline-flex items-center gap-1 text-[11px] text-indigo-900">
                  <input
                    type="checkbox"
                    checked={d.skipped}
                    onChange={(e) => onToggleSkipped(d.ymd, e.target.checked)}
                  />
                  No se embarca (pasa al {dayName(upcomingState[upcomingState.indexOf(d) + 1]!.iso)})
                </label>
              )}
            </div>
          );
        })}
      </div>
    </div>
  </div>
  );
}

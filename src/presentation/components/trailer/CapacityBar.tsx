import { AlertTriangle } from 'lucide-react';
import type { RemainingForPartDTO, TrailerSummaryDTO } from '@application/dto';
import { LOOSE_NO_FILL, palletsSentText } from '../weekly/weekLabels';

interface CapacityBarProps {
  summary: TrailerSummaryDTO;
  selectedPartCode?: string;
  remainingForPart?: RemainingForPartDTO | null;
}

export function CapacityBar({ summary, selectedPartCode, remainingForPart }: CapacityBarProps) {
  const { occupancyPercent, equivalentPositions, referencePositionsTotal, validation } = summary;
  const isOver = !validation.valid;
  const barWidth = Math.min(100, Math.max(0, occupancyPercent));

  return (
    <div
      className={`rounded-xl border p-4 shadow-sm transition ${
        isOver ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="font-semibold text-slate-900">
          {equivalentPositions} de {referencePositionsTotal} posiciones ·{' '}
          <span className={isOver ? 'text-red-700' : 'text-blue-700'}>{occupancyPercent} %</span>
          {selectedPartCode && remainingForPart && validation.valid && (
            <span className="font-normal text-slate-600">
              {' '}
              · caben {remainingForPart.additionalPallets} tarimas más de {selectedPartCode}
            </span>
          )}
        </div>
        <div className="text-xs text-slate-500">
          {summary.trailerType.name} (máx. {summary.trailerType.maxDestinations} destinos)
        </div>
      </div>

      <div className="mt-2.5 h-3 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className={`h-full transition-all duration-300 ${
            isOver ? 'bg-red-600' : occupancyPercent >= 90 ? 'bg-amber-500' : 'bg-blue-600'
          }`}
          style={{ width: `${barWidth}%` }}
        />
      </div>

      {validation.issues.length > 0 && (
        <div className="mt-2.5 space-y-1">
          {validation.issues.map((issue, idx) => (
            <div
              key={`${issue.code}-${idx}`}
              className="flex items-center gap-1.5 text-xs font-semibold text-red-700"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{issue.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Trailer de carga suelta (Springhill / Factory Zero): sin capacidad. En lugar de barra / % se
 * cuenta "N pallets enviados" con el desglose por destino; nunca hay sobrecupo.
 */
export function PalletsSentBar({ summary }: { summary: TrailerSummaryDTO }) {
  const byDest = new Map<string, number>();
  for (const item of summary.pallets) byDest.set(item.destinationName, (byDest.get(item.destinationName) ?? 0) + 1);
  const parts = Array.from(byDest).sort((a, b) => a[0].localeCompare(b[0]));
  const issues = summary.validation.issues;
  return (
    <div data-testid="pallets-sent" title={LOOSE_NO_FILL} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold text-slate-900">{palletsSentText(summary.pallets.length)}</span>
        <span className="text-xs text-slate-500">Carga suelta: no se llena</span>
      </div>
      {parts.length > 0 && (
        <div className="mt-1 text-xs text-slate-600">{parts.map(([name, n]) => `${name} ${n}`).join(' · ')}</div>
      )}
      {issues.length > 0 && (
        <div className="mt-2.5 space-y-1">
          {issues.map((issue, idx) => (
            <div key={`${issue.code}-${idx}`} className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{issue.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

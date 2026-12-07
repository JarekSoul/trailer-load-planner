import type { TrailerSummaryDTO } from '@application/dto';
import type { PartNumber } from '@domain/entities';

interface ColorLegendProps {
  summary: TrailerSummaryDTO;
  parts: PartNumber[];
}

export function ColorLegend({ summary, parts }: ColorLegendProps) {
  const partMap = new Map(parts.map((p) => [p.code, p]));
  const partTotals = new Map<
    string,
    { code: string; description: string; color: string; pallets: number; pieces: number; occPct: number }
  >();

  for (const item of summary.pallets) {
    const part = partMap.get(item.pallet.partCode);
    const curr = partTotals.get(item.pallet.partCode) ?? {
      code: item.pallet.partCode,
      description: part?.description ?? item.partDescription,
      color: item.color,
      pallets: 0,
      pieces: 0,
      occPct: 0,
    };
    curr.pallets += 1;
    curr.pieces += item.pallet.pieces;
    curr.occPct += item.occupancyPercent;
    partTotals.set(item.pallet.partCode, curr);
  }

  const partList = Array.from(partTotals.values());

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Colores por número de parte</h3>
        {partList.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Captura piezas para ver los números de parte cargados.
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {partList.map((item) => (
              <li key={item.code} className="flex items-start justify-between gap-2 text-xs">
                <div className="flex items-start gap-2">
                  <span
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded"
                    style={{ backgroundColor: item.color }}
                  />
                  <div>
                    <div className="font-semibold text-slate-900">{item.code}</div>
                    <div className="text-slate-500">{item.description}</div>
                  </div>
                </div>
                <div className="text-right tabular-nums text-slate-700">
                  <div className="font-medium">{item.pallets} tar.</div>
                  <div className="text-[11px] text-slate-500">
                    {item.pieces.toLocaleString('es-MX')} pzs · {Math.round(item.occPct * 10) / 10}%
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Totales por destino (LIFO)</h3>
        {summary.destinationZones.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">Sin destinos asignados.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {summary.destinationZones.map((zone, idx) => (
              <li
                key={zone.destinationId}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900">{zone.destinationName}</div>
                  <div className="text-[11px] text-slate-500">
                    {idx === 0 && summary.destinationZones.length > 1
                      ? 'Zona Nariz (descarga último)'
                      : summary.destinationZones.length > 1
                        ? 'Zona Puerta (descarga primero)'
                        : 'Trailer dedicado'}
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="font-semibold text-slate-800">{zone.palletCount} tarimas</div>
                  <div className="text-[11px] text-slate-500">
                    {zone.piecesTotal.toLocaleString('es-MX')} pzs · {zone.occupancyPercent}%
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

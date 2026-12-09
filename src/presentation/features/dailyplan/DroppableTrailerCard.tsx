import { useMemo } from 'react';
import { useDroppable } from '@dnd-kit/core';
import type { Trailer } from '@domain/entities';
import { container } from '@infrastructure/index';
import { CapacityBar, PalletsSentBar } from '@presentation/components/trailer/CapacityBar';
import { TrailerView } from '@presentation/components/trailer/TrailerView';
import { DraggableBlockChip } from '@presentation/features/dailyplan/DraggableBlockChip';

export function DroppableTrailerCard({
  trailer,
  summary,
  onToggleLock,
}: {
  trailer: Trailer;
  summary: ReturnType<typeof container.useCases.inspectTrailer.summarize>;
  onToggleLock: (palletId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: trailer.id });

  // Bloques por número de parte y destino para arrastrar un bloque completo rápido
  const blocks = useMemo(() => {
    const map = new Map<
      string,
      { partCode: string; destinationId: string; destinationName: string; color: string; count: number }
    >();
    for (const item of summary.pallets) {
      const key = `${item.pallet.partCode}::${item.pallet.destinationId}`;
      const curr = map.get(key) ?? {
        partCode: item.pallet.partCode,
        destinationId: item.pallet.destinationId,
        destinationName: item.destinationName,
        color: item.color,
        count: 0,
      };
      curr.count += 1;
      map.set(key, curr);
    }
    return Array.from(map.values());
  }, [summary.pallets]);

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-col gap-3 rounded-2xl border-2 bg-white p-4 shadow-sm transition ${
        isOver
          ? 'border-blue-500 ring-2 ring-blue-200'
          : summary.validation.valid
            ? 'border-slate-200'
            : 'border-red-400 bg-red-50/20'
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-slate-900">{trailer.id}</h3>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
          {trailer.pallets.length} tarimas
        </span>
      </div>

      {trailer.looseLoad ? <PalletsSentBar summary={summary} /> : <CapacityBar summary={summary} />}

      <TrailerView
        summary={summary}
        draggable
        dragContainerId={trailer.id}
        compact
        onToggleLock={onToggleLock}
      />

      {blocks.length > 0 && (
        <div className="no-print space-y-1.5 border-t border-slate-100 pt-2">
          <div className="text-[11px] font-semibold text-slate-500">
            Arrastrar bloque completo:
          </div>
          <div className="flex flex-wrap gap-1.5">
            {blocks.map((b) => (
              <DraggableBlockChip
                key={`${trailer.id}-${b.partCode}-${b.destinationId}`}
                sourceContainerId={trailer.id}
                partCode={b.partCode}
                destinationId={b.destinationId}
                label={`${b.partCode} (${b.count}) · ${b.destinationName}`}
                color={b.color}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

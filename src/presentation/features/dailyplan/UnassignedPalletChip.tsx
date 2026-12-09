import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Lock } from 'lucide-react';
import type { Pallet } from '@domain/entities';

export function UnassignedPalletChip({
  pallet,
  color,
  destinationName,
}: {
  pallet: Pallet;
  color: string;
  destinationName: string;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: pallet.id,
    data: {
      type: 'pallet',
      palletId: pallet.id,
      sourceContainerId: 'UNASSIGNED',
    },
  });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`flex cursor-grab items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs shadow-sm active:cursor-grabbing ${
        isDragging ? 'opacity-50' : ''
      }`}
    >
      <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: color }} />
      <span className="font-semibold text-slate-900">{pallet.partCode}</span>
      <span className="text-slate-600">{pallet.pieces} pzs</span>
      <span className="text-slate-400">· {destinationName}</span>
      {pallet.locked && <Lock className="h-3 w-3 text-amber-600" />}
    </div>
  );
}

import { useDroppable } from '@dnd-kit/core';
import type { Pallet } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { UnassignedPalletChip } from '@presentation/features/dailyplan/UnassignedPalletChip';

export function UnassignedTray({
  pallets,
  partsByCode,
  destinationsById,
}: {
  pallets: Pallet[];
  partsByCode: Map<string, ReturnType<typeof useCatalogStore.getState>['parts'][number]>;
  destinationsById: Map<string, ReturnType<typeof useCatalogStore.getState>['destinations'][number]>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'UNASSIGNED' });

  return (
    <div
      ref={setNodeRef}
      className={`rounded-2xl border-2 border-dashed p-4 transition ${
        isOver ? 'border-blue-500 bg-blue-50/40' : 'border-slate-300 bg-white'
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900">
          Sin asignar ({pallets.length} tarimas)
        </h3>
        <span className="text-xs text-slate-500">
          Arrastra tarimas desde aquí hacia cualquier camión (quedarán con 🔒 candado)
        </span>
      </div>

      {pallets.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">Toda la carga del día cabe en los camiones.</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {pallets.map((pallet) => {
            const part = partsByCode.get(pallet.partCode);
            const dest = destinationsById.get(pallet.destinationId);
            return (
              <UnassignedPalletChip
                key={pallet.id}
                pallet={pallet}
                color={part?.color ?? '#64748b'}
                destinationName={dest?.name ?? pallet.destinationId}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

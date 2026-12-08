import type { LoadPlan } from '@domain/entities';

export class LockPalletUseCase {
  toggle(plan: LoadPlan, palletId: string, locked?: boolean): LoadPlan {
    return {
      ...plan,
      trailers: plan.trailers.map((trailer) => ({
        ...trailer,
        pallets: trailer.pallets.map((pallet) => {
          if (pallet.id !== palletId) return pallet;
          return {
            ...pallet,
            locked: locked !== undefined ? locked : !pallet.locked,
          };
        }),
      })),
    };
  }
}

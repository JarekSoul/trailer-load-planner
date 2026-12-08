import type { Destination, Pallet, PartNumber, Trailer, TrailerType } from '@domain/entities';
import {
  LoadValidator,
  OccupancyCalculator,
  OCCUPANCY_EPSILON,
  PalletCalculator,
} from '@domain/index';
import type { PlannerInput, PlannerOutput, PlannerStrategy } from './PlannerStrategy';

function sortPalletsInsideTrailer(
  pallets: Pallet[],
  destinationsById: Map<string, Destination>,
): Pallet[] {
  // LIFO: el destino que se descarga primero (unloadOrder menor) va pegado a la puerta (al final del arreglo);
  // el último en descargarse va en la nariz (al inicio del arreglo).
  const copy = [...pallets];
  copy.sort((a, b) => {
    const orderA = destinationsById.get(a.destinationId)?.unloadOrder ?? Number.MAX_SAFE_INTEGER;
    const orderB = destinationsById.get(b.destinationId)?.unloadOrder ?? Number.MAX_SAFE_INTEGER;

    if (orderA !== orderB) {
      return orderB - orderA; // mayor unloadOrder primero (nariz)
    }
    if (a.destinationId !== b.destinationId) {
      return a.destinationId.localeCompare(b.destinationId);
    }
    if (a.partCode !== b.partCode) {
      return a.partCode.localeCompare(b.partCode);
    }
    return a.id.localeCompare(b.id);
  });

  return copy.map((pallet, index) => ({
    ...pallet,
    slotIndex: index,
  }));
}

function getTrailerOccupancy(
  trailer: Trailer,
  partsByCode: Map<string, PartNumber>,
  trailerType: TrailerType,
): number {
  return OccupancyCalculator.calculateTrailerOccupancy(trailer, partsByCode, trailerType);
}

function canAcceptDestination(
  trailer: Trailer,
  destinationId: string,
  maxDestinations: number,
): boolean {
  const existing = LoadValidator.collectTrailerDestinationIds(trailer);
  if (existing.includes(destinationId)) {
    return true;
  }
  return existing.length < maxDestinations;
}

function canPartGoToDestination(part: PartNumber | undefined, destinationId: string): boolean {
  if (!part?.allowedDestinations || part.allowedDestinations.length === 0) {
    return true;
  }
  return part.allowedDestinations.includes(destinationId);
}

function assignIntoTrailers(params: {
  trailers: Trailer[];
  destinationGroups: { destinationId: string; pallets: Pallet[]; totalOccupancy: number }[];
  trailerType: TrailerType;
  partsByCode: Map<string, PartNumber>;
}): { unassigned: Pallet[] } {
  const { trailers, destinationGroups, trailerType, partsByCode } = params;
  const leftoverGroups: { destinationId: string; pallets: Pallet[] }[] = [];

  // Paso 3: Llenar primero trailers "dedicados" (un destino por trailer)
  for (const group of destinationGroups) {
    const remainingForDest: Pallet[] = [];

    for (const pallet of group.pallets) {
      const part = partsByCode.get(pallet.partCode);
      const occ = part
        ? PalletCalculator.palletOccupancy(part.fillRule, trailerType)
        : pallet.occupancy;

      if (!canPartGoToDestination(part, group.destinationId)) {
        remainingForDest.push(pallet);
        continue;
      }

      // Buscar un trailer que esté vacío o dedicado únicamente a este destino
      const target = trailers.find((t) => {
        const dests = LoadValidator.collectTrailerDestinationIds(t);
        const isDedicatedOrEmpty =
          dests.length === 0 || (dests.length === 1 && dests[0] === group.destinationId);
        if (!isDedicatedOrEmpty) return false;
        const currentOcc = getTrailerOccupancy(t, partsByCode, trailerType);
        return currentOcc + occ <= 1 + OCCUPANCY_EPSILON;
      });

      if (target) {
        target.pallets.push({ ...pallet, occupancy: occ, locked: false });
        if (!target.destinationIds.includes(group.destinationId)) {
          target.destinationIds.push(group.destinationId);
        }
      } else {
        remainingForDest.push(pallet);
      }
    }

    if (remainingForDest.length > 0) {
      leftoverGroups.push({ destinationId: group.destinationId, pallets: remainingForDest });
    }
  }

  // Paso 4: Combinar sobrantes en trailers compartidos respetando maxDestinations
  const unassigned: Pallet[] = [];
  for (const group of leftoverGroups) {
    for (const pallet of group.pallets) {
      const part = partsByCode.get(pallet.partCode);
      const occ = part
        ? PalletCalculator.palletOccupancy(part.fillRule, trailerType)
        : pallet.occupancy;

      if (!canPartGoToDestination(part, group.destinationId)) {
        unassigned.push({ ...pallet, slotIndex: null, locked: false });
        continue;
      }

      // Priorizar trailer que ya tenga ese destino, luego cualquiera compatible con espacio
      const matchingDestTrailer = trailers.find((t) => {
        const dests = LoadValidator.collectTrailerDestinationIds(t);
        if (!dests.includes(group.destinationId)) return false;
        return getTrailerOccupancy(t, partsByCode, trailerType) + occ <= 1 + OCCUPANCY_EPSILON;
      });

      const sharedTrailer =
        matchingDestTrailer ??
        trailers.find((t) => {
          if (!canAcceptDestination(t, group.destinationId, trailerType.maxDestinations)) {
            return false;
          }
          return getTrailerOccupancy(t, partsByCode, trailerType) + occ <= 1 + OCCUPANCY_EPSILON;
        });

      if (sharedTrailer) {
        sharedTrailer.pallets.push({ ...pallet, occupancy: occ, locked: false });
        if (!sharedTrailer.destinationIds.includes(group.destinationId)) {
          sharedTrailer.destinationIds.push(group.destinationId);
        }
      } else {
        unassigned.push({ ...pallet, slotIndex: null, locked: false });
      }
    }
  }

  return { unassigned };
}

export class FirstFitDecreasingPlanner implements PlannerStrategy {
  readonly name = 'FirstFitDecreasing';

  plan(input: PlannerInput): PlannerOutput {
    const {
      planId,
      date,
      orders,
      unlockedPallets = [],
      lockedPalletsByTrailer = new Map<string, Pallet[]>(),
      trailerIds,
      truckCount,
      trailerType,
      partsByCode,
      destinationsById,
    } = input;

    const safeTruckCount = Math.max(0, Math.floor(truckCount));
    const trailers: Trailer[] = [];

    for (let i = 0; i < safeTruckCount; i++) {
      const id = trailerIds?.[i] ?? `Camión ${i + 1}`;
      const locked = (lockedPalletsByTrailer.get(id) ?? []).map((p) => ({ ...p, locked: true }));
      const destIds = Array.from(new Set(locked.map((p) => p.destinationId)));
      trailers.push({
        id,
        typeId: trailerType.id,
        destinationIds: destIds,
        pallets: locked,
      });
    }

    // 1. Convertir pedidos del día en tarimas
    const generatedPallets: Pallet[] = [];
    let seq = 1;
    for (const order of orders) {
      if (order.pieces <= 0) continue;
      const part = partsByCode.get(order.partCode);
      if (!part) continue;

      const created = PalletCalculator.createPalletsForPart({
        part,
        pieces: order.pieces,
        destinationId: order.destinationId,
        trailerType,
        idGenerator: (idx) => `auto-${order.partCode}-${order.destinationId}-${seq++}-${idx + 1}`,
      });
      generatedPallets.push(...created);
    }

    const allUnlocked = [...unlockedPallets, ...generatedPallets];

    // 2. Agrupar tarimas por destino y ordenar grupos por ocupación total descendente
    const byDest = new Map<string, Pallet[]>();
    for (const pallet of allUnlocked) {
      const list = byDest.get(pallet.destinationId) ?? [];
      list.push(pallet);
      byDest.set(pallet.destinationId, list);
    }

    const destinationGroups = Array.from(byDest.entries())
      .map(([destinationId, pallets]) => {
        // Mantener mismo número de parte junto dentro del grupo
        const sortedPallets = [...pallets].sort((a, b) => a.partCode.localeCompare(b.partCode));
        const totalOccupancy = sortedPallets.reduce((sum, p) => {
          const part = partsByCode.get(p.partCode);
          return sum + (part ? PalletCalculator.palletOccupancy(part.fillRule, trailerType) : p.occupancy);
        }, 0);
        return { destinationId, pallets: sortedPallets, totalOccupancy };
      })
      .sort((a, b) => b.totalOccupancy - a.totalOccupancy);

    const { unassigned } = assignIntoTrailers({
      trailers,
      destinationGroups,
      trailerType,
      partsByCode,
    });

    // 5. Dentro de cada trailer: respetar bloqueados o reordenar LIFO por destino + agrupar por número de parte
    const finalTrailers: Trailer[] = trailers.map((trailer) => {
      const destIds = LoadValidator.collectTrailerDestinationIds(trailer);
      // Si no tiene tarimas bloqueadas, ordenamos todo LIFO; si tiene tarimas bloqueadas, mantenemos su posición relativa
      // y colocamos las nuevas en orden LIFO alrededor o después según slotIndex.
      const locked = trailer.pallets.filter((p) => p.locked);
      const unlocked = trailer.pallets.filter((p) => !p.locked);

      let orderedPallets: Pallet[];
      if (locked.length === 0) {
        orderedPallets = sortPalletsInsideTrailer(unlocked, destinationsById);
      } else {
        const sortedUnlocked = sortPalletsInsideTrailer(unlocked, destinationsById);
        orderedPallets = [...locked, ...sortedUnlocked].map((p, idx) => ({
          ...p,
          slotIndex: idx,
        }));
      }

      return {
        ...trailer,
        destinationIds: destIds,
        pallets: orderedPallets,
      };
    });

    // 6. Calcular cuántos camiones extra harían falta para lo que no cupo (si no es por restricción de destino)
    const extraTrucksNeeded = this.estimateExtraTrucksNeeded(
      unassigned,
      trailerType,
      partsByCode,
    );

    return {
      plan: {
        id: planId,
        date,
        trailers: finalTrailers,
        unassigned,
      },
      extraTrucksNeeded,
    };
  }

  private estimateExtraTrucksNeeded(
    unassigned: Pallet[],
    trailerType: TrailerType,
    partsByCode: Map<string, PartNumber>,
  ): number {
    const assignable = unassigned.filter((p) =>
      canPartGoToDestination(partsByCode.get(p.partCode), p.destinationId),
    );
    if (assignable.length === 0) return 0;

    const byDest = new Map<string, Pallet[]>();
    for (const p of assignable) {
      const list = byDest.get(p.destinationId) ?? [];
      list.push(p);
      byDest.set(p.destinationId, list);
    }

    const groups = Array.from(byDest.entries())
      .map(([destinationId, pallets]) => ({
        destinationId,
        pallets,
        totalOccupancy: pallets.reduce((s, p) => s + p.occupancy, 0),
      }))
      .sort((a, b) => b.totalOccupancy - a.totalOccupancy);

    let extra = 0;
    let remaining = groups;
    while (remaining.length > 0 && extra < 50) {
      extra += 1;
      const tempTrailer: Trailer = {
        id: `Extra ${extra}`,
        typeId: trailerType.id,
        destinationIds: [],
        pallets: [],
      };
      const res = assignIntoTrailers({
        trailers: [tempTrailer],
        destinationGroups: remaining,
        trailerType,
        partsByCode,
      });

      if (res.unassigned.length === remaining.reduce((sum, g) => sum + g.pallets.length, 0)) {
        break;
      }

      const nextByDest = new Map<string, Pallet[]>();
      for (const p of res.unassigned) {
        const list = nextByDest.get(p.destinationId) ?? [];
        list.push(p);
        nextByDest.set(p.destinationId, list);
      }
      remaining = Array.from(nextByDest.entries())
        .map(([destinationId, pallets]) => ({
          destinationId,
          pallets,
          totalOccupancy: pallets.reduce((s, p) => s + p.occupancy, 0),
        }))
        .sort((a, b) => b.totalOccupancy - a.totalOccupancy);
    }

    return extra;
  }
}

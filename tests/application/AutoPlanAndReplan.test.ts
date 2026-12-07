import { describe, expect, it } from 'vitest';
import {
  AutoPlanLoadsUseCase,
  FirstFitDecreasingPlanner,
  LockPalletUseCase,
  MovePalletUseCase,
  ReplanKeepingLocksUseCase,
} from '@application/use-cases';
import { DEFAULT_TRAILER_TYPES, type Destination, type PartNumber } from '@domain/entities';
import { InMemoryPlanRepository } from './InMemoryRepositories';

const trailer53 = DEFAULT_TRAILER_TYPES[0]!;

const partA: PartNumber = {
  code: 'NP-4471',
  description: 'Parte A',
  color: '#2563eb',
  fillRule: { palletsPerFullTrailer: 26, piecesPerFullTrailer: 13000, stackable: false },
};

const partB: PartNumber = {
  code: 'NP-8820',
  description: 'Parte B',
  color: '#16a34a',
  fillRule: { palletsPerFullTrailer: 20, piecesPerFullTrailer: 10000, stackable: false },
};

const partsByCode = new Map([
  [partA.code, partA],
  [partB.code, partB],
]);

const destinationsById = new Map<string, Destination>([
  ['saltillo', { id: 'saltillo', name: 'Saltillo', unloadOrder: 1 }],
  ['laredo', { id: 'laredo', name: 'Laredo', unloadOrder: 2 }],
  ['monterrey', { id: 'monterrey', name: 'Monterrey', unloadOrder: 3 }],
]);

describe('AutoPlanLoads, MovePallet, LockPallet & ReplanKeepingLocks', () => {
  it('con 2 camiones y 3 destinos nunca pone más de 2 destinos por trailer y manda excedente a sin asignar', async () => {
    const planRepo = new InMemoryPlanRepository();
    const autoPlan = new AutoPlanLoadsUseCase(new FirstFitDecreasingPlanner(), planRepo);

    const res = await autoPlan.execute({
      date: '2026-11-25',
      truckCount: 2,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
      orders: [
        { partCode: 'NP-4471', pieces: 7500, destinationId: 'saltillo' }, // 15 tarimas
        { partCode: 'NP-8820', pieces: 5000, destinationId: 'laredo' }, // 10 tarimas
        { partCode: 'NP-4471', pieces: 4000, destinationId: 'monterrey' }, // 8 tarimas
      ],
      save: true,
    });

    expect(res.plan.trailers).toHaveLength(2);
    for (const trailer of res.plan.trailers) {
      expect(trailer.destinationIds.length).toBeLessThanOrEqual(2);
    }
    // Todas las validaciones pasan (sin sobrecupo ni >2 destinos)
    expect(res.validation.valid).toBe(true);
    const saved = await planRepo.load('2026-11-25');
    expect(saved).not.toBeNull();
  });

  it('ordena destinos dentro del trailer en orden LIFO (unloadOrder menor en la puerta/final)', async () => {
    const autoPlan = new AutoPlanLoadsUseCase(new FirstFitDecreasingPlanner());
    const res = await autoPlan.execute({
      date: '2026-11-25',
      truckCount: 1,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
      orders: [
        { partCode: 'NP-4471', pieces: 2500, destinationId: 'saltillo' }, // unloadOrder 1 (puerta)
        { partCode: 'NP-4471', pieces: 2500, destinationId: 'laredo' }, // unloadOrder 2 (nariz)
      ],
    });

    const pallets = res.plan.trailers[0]!.pallets;
    expect(pallets[0]!.destinationId).toBe('laredo');
    expect(pallets[pallets.length - 1]!.destinationId).toBe('saltillo');
  });

  it('al mover manualmente una tarima queda bloqueada y ReplanKeepingLocks la respeta en su camión', async () => {
    const autoPlan = new AutoPlanLoadsUseCase(new FirstFitDecreasingPlanner());
    const moveUc = new MovePalletUseCase();
    const lockUc = new LockPalletUseCase();
    const replanUc = new ReplanKeepingLocksUseCase();

    const initial = await autoPlan.execute({
      date: '2026-11-25',
      truckCount: 2,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
      orders: [
        { partCode: 'NP-4471', pieces: 6500, destinationId: 'saltillo' }, // 13 tarimas -> Camión 1
        { partCode: 'NP-8820', pieces: 5000, destinationId: 'laredo' }, // 10 tarimas -> Camión 2
      ],
    });

    const palletToMove = initial.plan.trailers[0]!.pallets[0]!;
    const trailerTypesById = new Map([[trailer53.id, trailer53]]);

    // Mover esa tarima al Camión 2: queda locked = true
    const moved = moveUc.execute({
      plan: initial.plan,
      palletId: palletToMove.id,
      targetTrailerId: 'Camión 2',
      trailerTypesById,
      partsByCode,
    });

    const movedPalletInTruck2 = moved.plan.trailers[1]!.pallets.find(
      (p) => p.id === palletToMove.id,
    );
    expect(movedPalletInTruck2?.locked).toBe(true);

    // Reacomodar manteniendo candados
    const replanned = replanUc.execute({
      plan: moved.plan,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
    });

    const stillInTruck2 = replanned.plan.trailers[1]!.pallets.find(
      (p) => p.id === palletToMove.id,
    );
    expect(stillInTruck2).toBeDefined();
    expect(stillInTruck2?.locked).toBe(true);

    // Soltar candado y verificar
    const unlocked = lockUc.toggle(replanned.plan, palletToMove.id, false);
    const unlockedPallet = unlocked.trailers[1]!.pallets.find((p) => p.id === palletToMove.id);
    expect(unlockedPallet?.locked).toBe(false);
  });

  it('manda a unassigned e informa extraTrucksNeeded cuando no cabe en N camiones', async () => {
    const autoPlan = new AutoPlanLoadsUseCase(new FirstFitDecreasingPlanner());
    const res = await autoPlan.execute({
      date: '2026-11-25',
      truckCount: 1,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
      orders: [{ partCode: 'NP-4471', pieces: 26000, destinationId: 'saltillo' }], // 52 tarimas = 2 trailers
    });

    expect(res.plan.trailers[0]!.pallets).toHaveLength(26);
    expect(res.plan.unassigned).toHaveLength(26);
    expect(res.extraTrucksNeeded).toBe(1);
  });

  it('movePartBlock mueve un bloque completo de un camión a otro y a unassigned', async () => {
    const autoPlan = new AutoPlanLoadsUseCase(new FirstFitDecreasingPlanner());
    const moveUc = new MovePalletUseCase();
    const trailerTypesById = new Map([[trailer53.id, trailer53]]);

    const initial = await autoPlan.execute({
      date: '2026-11-25',
      truckCount: 2,
      trailerType: trailer53,
      partsByCode,
      destinationsById,
      orders: [
        { partCode: 'NP-4471', pieces: 2000, destinationId: 'saltillo' }, // 4 tarimas
        { partCode: 'NP-8820', pieces: 2000, destinationId: 'laredo' }, // 4 tarimas
      ],
    });

    const movedToTruck2 = moveUc.movePartBlock({
      plan: initial.plan,
      sourceTrailerId: 'Camión 1',
      partCode: 'NP-4471',
      destinationId: 'saltillo',
      targetTrailerId: 'Camión 2',
      trailerTypesById,
      partsByCode,
    });

    expect(
      movedToTruck2.plan.trailers[1]!.pallets.filter((p) => p.partCode === 'NP-4471'),
    ).toHaveLength(4);

    const movedToUnassigned = moveUc.movePartBlock({
      plan: movedToTruck2.plan,
      sourceTrailerId: 'Camión 2',
      partCode: 'NP-4471',
      destinationId: 'saltillo',
      targetTrailerId: 'UNASSIGNED',
      trailerTypesById,
      partsByCode,
    });

    expect(movedToUnassigned.plan.unassigned).toHaveLength(4);
  });
});

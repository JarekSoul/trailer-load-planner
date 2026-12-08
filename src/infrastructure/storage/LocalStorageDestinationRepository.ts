import type { Destination } from '@domain/entities';
import type { DestinationRepository } from '@application/ports';
import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';

const STORAGE_KEY = 'tlp_destinations_v1';

export const DEFAULT_SAMPLE_DESTINATIONS: Destination[] = [
  { id: 'saltillo', name: 'Saltillo', unloadOrder: 1 },
  { id: 'laredo', name: 'Laredo', unloadOrder: 2 },
  { id: 'monterrey', name: 'Monterrey', unloadOrder: 3 },
];

export class LocalStorageDestinationRepository implements DestinationRepository {
  async getAll(): Promise<Destination[]> {
    try {
      const raw = safeGetItem(STORAGE_KEY);
      if (!raw) {
        await this.saveAll(DEFAULT_SAMPLE_DESTINATIONS);
        return DEFAULT_SAMPLE_DESTINATIONS;
      }
      const parsed = JSON.parse(raw) as Destination[];
      return Array.isArray(parsed) ? parsed : DEFAULT_SAMPLE_DESTINATIONS;
    } catch {
      return DEFAULT_SAMPLE_DESTINATIONS;
    }
  }

  async save(destination: Destination): Promise<void> {
    const current = await this.getAll();
    const idx = current.findIndex((d) => d.id === destination.id);
    const next = [...current];
    if (idx >= 0) {
      next[idx] = destination;
    } else {
      next.push(destination);
    }
    await this.saveAll(next);
  }

  async saveAll(destinations: Destination[]): Promise<void> {
    setItemOrThrow(STORAGE_KEY, JSON.stringify(destinations));
  }

  async delete(id: string): Promise<void> {
    const current = await this.getAll();
    const next = current.filter((d) => d.id !== id);
    await this.saveAll(next);
  }
}

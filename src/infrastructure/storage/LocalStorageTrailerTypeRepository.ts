import { DEFAULT_TRAILER_TYPES, type TrailerType } from '@domain/entities';
import type { TrailerTypeRepository } from '@application/ports';
import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';

const STORAGE_KEY = 'tlp_trailer_types_v1';

export class LocalStorageTrailerTypeRepository implements TrailerTypeRepository {
  async getAll(): Promise<TrailerType[]> {
    try {
      const raw = safeGetItem(STORAGE_KEY);
      if (!raw) {
        await this.saveAll(DEFAULT_TRAILER_TYPES);
        return DEFAULT_TRAILER_TYPES;
      }
      const parsed = JSON.parse(raw) as TrailerType[];
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_TRAILER_TYPES;
    } catch {
      return DEFAULT_TRAILER_TYPES;
    }
  }

  async save(trailerType: TrailerType): Promise<void> {
    const current = await this.getAll();
    const idx = current.findIndex((t) => t.id === trailerType.id);
    const next = [...current];
    if (idx >= 0) {
      next[idx] = trailerType;
    } else {
      next.push(trailerType);
    }
    await this.saveAll(next);
  }

  async saveAll(trailerTypes: TrailerType[]): Promise<void> {
    setItemOrThrow(STORAGE_KEY, JSON.stringify(trailerTypes));
  }
}

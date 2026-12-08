import type { PartNumber } from '@domain/entities';
import type { CatalogRepository } from '@application/ports';
import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';

const STORAGE_KEY = 'tlp_catalog_parts_v1';

export const DEFAULT_SAMPLE_PARTS: PartNumber[] = [
  {
    code: 'NP-4471',
    description: 'Soporte lateral chasis',
    color: '#2563eb',
    fillRule: {
      palletsPerFullTrailer: 26,
      piecesPerFullTrailer: 13000,
      stackable: false,
    },
  },
  {
    code: 'NP-8820',
    description: 'Travesaño delantero',
    color: '#16a34a',
    fillRule: {
      palletsPerFullTrailer: 20,
      piecesPerFullTrailer: 8000,
      stackable: false,
    },
  },
  {
    code: 'NP-3105',
    description: 'Módulo puerta trasera',
    color: '#ea580c',
    fillRule: {
      palletsPerFullTrailer: 30,
      piecesPerFullTrailer: 18000,
      stackable: false,
    },
  },
  {
    code: 'NP-5590',
    description: 'Refuerzo piso estibable',
    color: '#9333ea',
    fillRule: {
      palletsPerFullTrailer: 24,
      piecesPerFullTrailer: 9600,
      stackable: true,
    },
  },
];

export class LocalStorageCatalogRepository implements CatalogRepository {
  async getAll(): Promise<PartNumber[]> {
    try {
      const raw = safeGetItem(STORAGE_KEY);
      if (!raw) {
        await this.saveAll(DEFAULT_SAMPLE_PARTS);
        return DEFAULT_SAMPLE_PARTS;
      }
      const parsed = JSON.parse(raw) as PartNumber[];
      return Array.isArray(parsed) ? parsed : DEFAULT_SAMPLE_PARTS;
    } catch {
      return DEFAULT_SAMPLE_PARTS;
    }
  }

  async save(part: PartNumber): Promise<void> {
    const current = await this.getAll();
    const idx = current.findIndex((p) => p.code === part.code);
    const next = [...current];
    if (idx >= 0) {
      next[idx] = part;
    } else {
      next.push(part);
    }
    await this.saveAll(next);
  }

  async saveAll(parts: PartNumber[]): Promise<void> {
    setItemOrThrow(STORAGE_KEY, JSON.stringify(parts));
  }

  async delete(code: string): Promise<void> {
    const current = await this.getAll();
    const next = current.filter((p) => p.code !== code);
    await this.saveAll(next);
  }
}

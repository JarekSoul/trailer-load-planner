import { create } from 'zustand';
import type { ConfigureFillRuleInput } from '@application/dto';
import type { Destination, PartNumber, TrailerType } from '@domain/entities';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { missingPartsFromCodeList, type GmCodeEntry } from '@domain/shipping/GmCodes';
import { appendAuditLog, container, registerRehydrator } from '@presentation/gateway';

interface CatalogState {
  parts: PartNumber[];
  destinations: Destination[];
  trailerTypes: TrailerType[];
  loaded: boolean;
  initialize: () => Promise<void>;
  savePartRule: (input: ConfigureFillRuleInput) => Promise<PartNumber>;
  deletePartRule: (code: string) => Promise<void>;
  /** Agrega al catálogo las partes de la lista de códigos EAS que faltan (nunca modifica las existentes). */
  importPartsFromCodeList: (entries: GmCodeEntry[]) => Promise<{ added: number; skipped: string[] }>;
  saveTrailerType: (trailerType: TrailerType) => Promise<TrailerType>;
  addDestination: (name: string, unloadOrder?: number) => Promise<Destination>;
  saveDestination: (destination: Destination) => Promise<Destination>;
  deleteDestination: (id: string) => Promise<void>;
  setCatalogData: (data: {
    parts: PartNumber[];
    destinations: Destination[];
    trailerTypes: TrailerType[];
  }) => void;
}

const PART_COLORS = ['#7c3aed', '#0891b2', '#ea580c', '#059669', '#dc2626', '#2563eb', '#ca8a04', '#db2777'];

export const useCatalogStore = create<CatalogState>((set, get) => ({
  parts: [],
  destinations: [],
  trailerTypes: DEFAULT_TRAILER_TYPES,
  loaded: false,

  initialize: async () => {
    if (get().loaded) return;
    const [parts, destinations, trailerTypes] = await Promise.all([
      container.repositories.catalogRepo.getAll(),
      container.repositories.destinationRepo.getAll(),
      container.repositories.trailerTypeRepo.getAll(),
    ]);
    set({ parts, destinations, trailerTypes, loaded: true });
  },

  savePartRule: async (input) => {
    const saved = await container.useCases.configureFillRule.execute(input);
    const current = get().parts;
    const exists = current.some((p) => p.code === saved.code);
    const next = exists
      ? current.map((p) => (p.code === saved.code ? saved : p))
      : [...current, saved];
    set({ parts: next });
    appendAuditLog('PART_SAVED', `Regla guardada: ${saved.code}`);
    return saved;
  },

  deletePartRule: async (code) => {
    const next = get().parts.filter((p) => p.code !== code);
    if (container.repositories.catalogRepo.delete) {
      await container.repositories.catalogRepo.delete(code);
    } else if (container.repositories.catalogRepo.saveAll) {
      await container.repositories.catalogRepo.saveAll(next);
    }
    set({ parts: next });
    appendAuditLog('PART_DELETED', `Número de parte eliminado: ${code}`);
  },

  importPartsFromCodeList: async (entries) => {
    const { parts, skipped } = missingPartsFromCodeList(entries, get().parts.map((p) => p.code));
    for (const [i, p] of parts.entries()) {
      await get().savePartRule({
        code: p.code,
        description: p.description,
        color: PART_COLORS[(get().parts.length + i) % PART_COLORS.length]!,
        fillRule: { palletsPerFullTrailer: p.palletsPerFullTrailer, piecesPerFullTrailer: p.piecesPerFullTrailer, stackable: false },
      });
    }
    return { added: parts.length, skipped };
  },

  saveTrailerType: async (trailerType) => {
    const saved = await container.useCases.saveTrailerType.execute(trailerType);
    const current = get().trailerTypes;
    const exists = current.some((t) => t.id === saved.id);
    const next = exists
      ? current.map((t) => (t.id === saved.id ? saved : t))
      : [...current, saved];
    set({ trailerTypes: next });
    return saved;
  },

  addDestination: async (name, unloadOrder) => {
    const existing = get().destinations;
    const nextOrder =
      unloadOrder ??
      (existing.reduce((max, d) => Math.max(max, d.unloadOrder ?? 0), 0) + 1);
    const created = await container.useCases.addDestination.execute({
      name,
      unloadOrder: nextOrder,
    });
    const idx = existing.findIndex((d) => d.id === created.id);
    const next =
      idx >= 0
        ? existing.map((d) => (d.id === created.id ? created : d))
        : [...existing, created];
    set({ destinations: next });
    return created;
  },

  saveDestination: async (destination) => {
    await container.repositories.destinationRepo.save(destination);
    const current = get().destinations;
    const exists = current.some((d) => d.id === destination.id);
    const next = exists
      ? current.map((d) => (d.id === destination.id ? destination : d))
      : [...current, destination];
    set({ destinations: next });
    appendAuditLog('DEST_SAVED', `Destino guardado: ${destination.name}`);
    return destination;
  },

  deleteDestination: async (id) => {
    const target = get().destinations.find((d) => d.id === id);
    const next = get().destinations.filter((d) => d.id !== id);
    if (container.repositories.destinationRepo.delete) {
      await container.repositories.destinationRepo.delete(id);
    } else if (container.repositories.destinationRepo.saveAll) {
      await container.repositories.destinationRepo.saveAll(next);
    }
    set({ destinations: next });
    appendAuditLog('DEST_DELETED', `Destino eliminado: ${target?.name ?? id}`);
  },

  setCatalogData: ({ parts, destinations, trailerTypes }) => {
    set({ parts, destinations, trailerTypes, loaded: true });
  },
}));

// Tras restaurar un respaldo, el catálogo se vuelve a leer del storage (si ya estaba cargado).
registerRehydrator('useCatalogStore', () => {
  if (!useCatalogStore.getState().loaded) return;
  void Promise.all([
    container.repositories.catalogRepo.getAll(),
    container.repositories.destinationRepo.getAll(),
    container.repositories.trailerTypeRepo.getAll(),
  ]).then(([parts, destinations, trailerTypes]) => useCatalogStore.setState({ parts, destinations, trailerTypes }));
});

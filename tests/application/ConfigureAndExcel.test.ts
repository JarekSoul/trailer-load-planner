import { describe, expect, it } from 'vitest';
import {
  AddDestinationUseCase,
  ConfigureFillRuleUseCase,
  ExportPlanUseCase,
  ImportFromExcelUseCase,
  type ExcelWorkbookReader,
} from '@application/use-cases';
import { DEFAULT_TRAILER_TYPES, type LoadPlan } from '@domain/entities';
import { OverCapacityError } from '@domain/errors';
import {
  FakePlanExporter,
  InMemoryCatalogRepository,
  InMemoryDestinationRepository,
  InMemoryTrailerTypeRepository,
} from './InMemoryRepositories';

describe('ConfigureFillRule, ImportFromExcel & ExportPlan use cases', () => {
  it('configura regla de llenado y agrega destinos en repositorios', async () => {
    const catalogRepo = new InMemoryCatalogRepository();
    const destRepo = new InMemoryDestinationRepository();

    const configureUc = new ConfigureFillRuleUseCase(catalogRepo);
    const addDestUc = new AddDestinationUseCase(destRepo);

    await configureUc.execute({
      code: 'NP-100',
      description: 'Bracket acero',
      color: '#f59e0b',
      fillRule: {
        palletsPerFullTrailer: 24,
        piecesPerFullTrailer: 12000,
        stackable: false,
      },
    });
    const dest = await addDestUc.execute({ name: 'San Luis Potosí', unloadOrder: 1 });

    const parts = await catalogRepo.getAll();
    const dests = await destRepo.getAll();

    expect(parts).toHaveLength(1);
    expect(parts[0]!.fillRule.palletsPerFullTrailer).toBe(24);
    expect(dests).toHaveLength(1);
    expect(dest.id).toBe('san-luis-potosi');
  });

  it('importa catálogo (merge), reporta errores por fila y suma o reemplaza pedidos', async () => {
    const catalogRepo = new InMemoryCatalogRepository([
      {
        code: 'NP-EXIST',
        description: 'Existente',
        color: '#2563eb',
        fillRule: { palletsPerFullTrailer: 26, piecesPerFullTrailer: 13000, stackable: false },
      },
    ]);
    const destRepo = new InMemoryDestinationRepository([
      { id: 'saltillo', name: 'Saltillo', unloadOrder: 1 },
    ]);
    const typeRepo = new InMemoryTrailerTypeRepository();

    const fakeReader: ExcelWorkbookReader = {
      async parseWorkbook() {
        return {
          parts: [
            {
              code: 'NP-NEW',
              description: 'Nuevo',
              color: '#16a34a',
              fillRule: { palletsPerFullTrailer: 20, piecesPerFullTrailer: 8000, stackable: false },
            },
          ],
          destinations: [],
          trailerTypes: [],
          orders: [
            { date: '2026-11-25', partCode: 'NP-NEW', pieces: 4000, destinationId: 'saltillo' },
            { date: '2026-11-25', partCode: 'NP-UNKNOWN', pieces: 100, destinationId: 'saltillo' },
          ],
          errors: [],
        };
      },
    };

    const importUc = new ImportFromExcelUseCase(fakeReader, catalogRepo, destRepo, typeRepo);
    const preview = await importUc.preview(new ArrayBuffer(0));

    const result = await importUc.applyImport({
      preview,
      existingOrders: [
        { date: '2026-11-25', partCode: 'NP-NEW', pieces: 2000, destinationId: 'saltillo' },
      ],
      orderMode: 'merge',
    });

    // Catálogo conserva existente y agrega nuevo
    expect(result.mergedParts.map((p) => p.code).sort()).toEqual(['NP-EXIST', 'NP-NEW']);
    // Pedido válido suma 2000 + 4000 = 6000
    expect(result.resultingOrders).toEqual([
      { date: '2026-11-25', partCode: 'NP-NEW', pieces: 6000, destinationId: 'saltillo' },
    ]);
    // Pedido inválido genera reporte de error
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.message).toContain('NP-UNKNOWN');
  });

  it('ExportPlan bloquea exportación estricta si hay sobrecupo y permite plan válido', async () => {
    const exporter = new FakePlanExporter();
    const exportUc = new ExportPlanUseCase(exporter);
    const trailer53 = DEFAULT_TRAILER_TYPES[0]!;
    const trailerTypesById = new Map([[trailer53.id, trailer53]]);
    const partsByCode = new Map([
      [
        'NP-1',
        {
          code: 'NP-1',
          description: 'Test',
          color: '#000',
          fillRule: { palletsPerFullTrailer: 1, piecesPerFullTrailer: 100, stackable: false },
        },
      ],
    ]);

    const overPlan: LoadPlan = {
      id: 'p1',
      date: '2026-11-25',
      trailers: [
        {
          id: 'Camión 1',
          typeId: trailer53.id,
          destinationIds: ['saltillo'],
          pallets: [
            {
              id: 'a',
              partCode: 'NP-1',
              destinationId: 'saltillo',
              pieces: 100,
              occupancy: 1,
              slotIndex: 0,
              locked: false,
            },
            {
              id: 'b',
              partCode: 'NP-1',
              destinationId: 'saltillo',
              pieces: 100,
              occupancy: 1,
              slotIndex: 1,
              locked: false,
            },
          ],
        },
      ],
      unassigned: [],
    };

    await expect(
      exportUc.execute({ plan: overPlan, trailerTypesById, partsByCode }),
    ).rejects.toThrow(OverCapacityError);

    const validPlan: LoadPlan = {
      ...overPlan,
      trailers: [
        {
          ...overPlan.trailers[0]!,
          pallets: [overPlan.trailers[0]!.pallets[0]!],
        },
      ],
    };

    const blob = await exportUc.execute({ plan: validPlan, trailerTypesById, partsByCode });
    expect(blob).toBeInstanceOf(Blob);
    expect(exporter.lastExported?.id).toBe('p1');
  });
});

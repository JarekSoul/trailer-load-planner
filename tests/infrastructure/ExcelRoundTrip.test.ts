import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  AutoPlanLoadsUseCase,
  ExportPlanUseCase,
  FirstFitDecreasingPlanner,
  ImportFromExcelUseCase,
} from '@application/use-cases';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import {
  buildSampleTemplateWorkbookBlob,
  ExcelPlanExporter,
  ExcelWorkbookAdapter,
} from '@infrastructure/index';
import {
  InMemoryCatalogRepository,
  InMemoryDestinationRepository,
  InMemoryTrailerTypeRepository,
} from '../application/InMemoryRepositories';

describe('ExcelWorkbookAdapter & ExcelPlanExporter', () => {
  it('importa la plantilla con 50 pedidos, auto-acomoda y exporta Plan_Carga', async () => {
    const templateBlob = await buildSampleTemplateWorkbookBlob();
    const buffer = await templateBlob.arrayBuffer();

    const catalogRepo = new InMemoryCatalogRepository();
    const destRepo = new InMemoryDestinationRepository();
    const typeRepo = new InMemoryTrailerTypeRepository([]);
    const reader = new ExcelWorkbookAdapter();

    const importUc = new ImportFromExcelUseCase(reader, catalogRepo, destRepo, typeRepo);
    const preview = await importUc.preview(buffer);
    expect(preview.orders).toHaveLength(50);
    expect(preview.errors).toHaveLength(0);

    const applied = await importUc.applyImport({
      preview,
      existingOrders: [],
      orderMode: 'replace',
    });
    expect(applied.resultingOrders).toHaveLength(50);
    expect(applied.errors).toHaveLength(0);

    const partsByCode = new Map(applied.mergedParts.map((p) => [p.code, p]));
    const destsById = new Map(applied.mergedDestinations.map((d) => [d.id, d]));
    const trailer53 = applied.mergedTrailerTypes[0] ?? DEFAULT_TRAILER_TYPES[0]!;

    const autoPlan = new AutoPlanLoadsUseCase(new FirstFitDecreasingPlanner());
    const planned = await autoPlan.execute({
      date: applied.resultingOrders[0]!.date,
      orders: applied.resultingOrders,
      truckCount: 4,
      trailerType: trailer53,
      partsByCode,
      destinationsById: destsById,
    });

    const exporter = new ExcelPlanExporter(async () => applied.mergedDestinations);
    const exportUc = new ExportPlanUseCase(exporter);
    const outBlob = await exportUc.execute({
      plan: planned.plan,
      trailerTypesById: new Map([[trailer53.id, trailer53]]),
      partsByCode,
    });

    const outWb = XLSX.read(await outBlob.arrayBuffer(), { type: 'array' });
    expect(outWb.SheetNames).toContain('Plan_Carga');
    expect(outWb.SheetNames).toContain('Detalle_Tarimas');
    const planRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(outWb.Sheets['Plan_Carga']!);
    expect(planRows.length).toBeGreaterThan(0);
    expect(planRows[0]).toHaveProperty('Camion');
    expect(planRows[0]).toHaveProperty('Ocupacion%');
  });
});

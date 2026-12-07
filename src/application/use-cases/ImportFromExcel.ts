import type { Destination, PartNumber, TrailerType } from '@domain/entities';
import type { ExcelImportPreview, ExcelRowError } from '../dto';
import type {
  CatalogRepository,
  DestinationRepository,
  OrderRecord,
  TrailerTypeRepository,
} from '../ports';

export interface ExcelWorkbookReader {
  parseWorkbook(fileBuffer: ArrayBuffer): Promise<ExcelImportPreview>;
}

export type OrderImportMode = 'replace' | 'merge';

export interface ImportApplyResult {
  mergedParts: PartNumber[];
  mergedDestinations: Destination[];
  mergedTrailerTypes: TrailerType[];
  resultingOrders: (OrderRecord & { date: string })[];
  errors: ExcelRowError[];
}

export class ImportFromExcelUseCase {
  constructor(
    private readonly reader: ExcelWorkbookReader,
    private readonly catalogRepo: CatalogRepository,
    private readonly destinationRepo: DestinationRepository,
    private readonly trailerTypeRepo: TrailerTypeRepository,
  ) {}

  async preview(fileBuffer: ArrayBuffer): Promise<ExcelImportPreview> {
    return this.reader.parseWorkbook(fileBuffer);
  }

  async applyImport(params: {
    preview: ExcelImportPreview;
    existingOrders: (OrderRecord & { date: string })[];
    orderMode: OrderImportMode;
  }): Promise<ImportApplyResult> {
    const { preview, existingOrders, orderMode } = params;

    // 1. Merge catálogo por NoParte (actualiza existentes, agrega nuevos, no borra)
    const existingParts = await this.catalogRepo.getAll();
    const partsMap = new Map<string, PartNumber>();
    for (const part of existingParts) {
      partsMap.set(part.code, part);
    }
    for (const imported of preview.parts) {
      const prev = partsMap.get(imported.code);
      partsMap.set(imported.code, {
        ...imported,
        // Conservar color previo si el importado usó uno genérico o asignado
        color: prev?.color ?? imported.color,
        allowedDestinations: prev?.allowedDestinations ?? imported.allowedDestinations,
      });
    }
    const mergedParts = Array.from(partsMap.values());
    if (this.catalogRepo.saveAll) {
      await this.catalogRepo.saveAll(mergedParts);
    } else {
      for (const part of preview.parts) {
        await this.catalogRepo.save(partsMap.get(part.code)!);
      }
    }

    // 2. Merge destinos
    const existingDests = await this.destinationRepo.getAll();
    const destsMap = new Map<string, Destination>();
    for (const d of existingDests) destsMap.set(d.id, d);
    for (const d of preview.destinations) destsMap.set(d.id, d);
    const mergedDestinations = Array.from(destsMap.values());
    if (this.destinationRepo.saveAll) {
      await this.destinationRepo.saveAll(mergedDestinations);
    } else {
      for (const d of preview.destinations) await this.destinationRepo.save(d);
    }

    // 3. Merge tipos de trailer
    const existingTypes = await this.trailerTypeRepo.getAll();
    const typesMap = new Map<string, TrailerType>();
    for (const t of existingTypes) typesMap.set(t.id, t);
    for (const t of preview.trailerTypes) typesMap.set(t.id, t);
    const mergedTrailerTypes = Array.from(typesMap.values());
    if (this.trailerTypeRepo.saveAll) {
      await this.trailerTypeRepo.saveAll(mergedTrailerTypes);
    } else {
      for (const t of preview.trailerTypes) await this.trailerTypeRepo.save(t);
    }

    // 4. Validar pedidos contra catálogo y destinos resultantes
    const validationErrors: ExcelRowError[] = [...preview.errors];
    const validOrders: (OrderRecord & { date: string })[] = [];

    preview.orders.forEach((order, idx) => {
      if (!partsMap.has(order.partCode)) {
        validationErrors.push({
          sheet: 'Pedidos_Dia',
          row: idx + 2,
          message: `Número de parte "${order.partCode}" sin regla de llenado en catálogo.`,
        });
        return;
      }
      if (!destsMap.has(order.destinationId)) {
        validationErrors.push({
          sheet: 'Pedidos_Dia',
          row: idx + 2,
          message: `Destino "${order.destinationId}" inexistente en Destinos.`,
        });
        return;
      }
      if (!Number.isFinite(order.pieces) || order.pieces < 0) {
        validationErrors.push({
          sheet: 'Pedidos_Dia',
          row: idx + 2,
          message: `Piezas inválidas (${order.pieces}) para "${order.partCode}".`,
        });
        return;
      }
      validOrders.push(order);
    });

    // 5. Reemplazar o sumar pedidos
    let resultingOrders: (OrderRecord & { date: string })[];
    if (orderMode === 'replace') {
      resultingOrders = validOrders;
    } else {
      const mergedMap = new Map<string, OrderRecord & { date: string }>();
      for (const o of existingOrders) {
        const key = `${o.date}::${o.partCode}::${o.destinationId}`;
        mergedMap.set(key, { ...o });
      }
      for (const o of validOrders) {
        const key = `${o.date}::${o.partCode}::${o.destinationId}`;
        const prev = mergedMap.get(key);
        if (prev) {
          prev.pieces += o.pieces;
        } else {
          mergedMap.set(key, { ...o });
        }
      }
      resultingOrders = Array.from(mergedMap.values());
    }

    return {
      mergedParts,
      mergedDestinations,
      mergedTrailerTypes,
      resultingOrders,
      errors: validationErrors,
    };
  }
}

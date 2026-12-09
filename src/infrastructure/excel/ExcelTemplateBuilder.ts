import { XLSX, loadXlsx } from './xlsxLoader';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { DEFAULT_SAMPLE_PARTS } from '../storage/LocalStorageCatalogRepository';
import { DEFAULT_SAMPLE_DESTINATIONS } from '../storage/LocalStorageDestinationRepository';

export async function buildSampleTemplateWorkbookBlob(): Promise<Blob> {
  await loadXlsx();
  const wb = XLSX.utils.book_new();

  const catalogRows = DEFAULT_SAMPLE_PARTS.map((p) => ({
    NoParte: p.code,
    Descripcion: p.description,
    TarimasPorTrailer: p.fillRule.palletsPerFullTrailer,
    PiezasPorTrailer: p.fillRule.piecesPerFullTrailer,
    Apilable: p.fillRule.stackable ? 'SI' : 'NO',
    LargoIn: p.fillRule.overrideDims?.lengthIn ?? '',
    AnchoIn: p.fillRule.overrideDims?.widthIn ?? '',
  }));

  const destRows = DEFAULT_SAMPLE_DESTINATIONS.map((d) => ({
    IdDestino: d.id,
    Nombre: d.name,
    OrdenDescarga: d.unloadOrder ?? 1,
  }));

  const typeRows = DEFAULT_TRAILER_TYPES.map((t) => ({
    IdTipo: t.id,
    Nombre: t.name,
    LargoIn: t.lengthIn,
    AnchoIn: t.widthIn,
    TarimasAncho: t.palletsWide,
    MaxDestinos: t.maxDestinations,
  }));

  // 50 pedidos de ejemplo para probar la importación y el auto-acomodo
  const today = new Date().toISOString().slice(0, 10);
  const orderRows = Array.from({ length: 50 }, (_, idx) => {
    const part = DEFAULT_SAMPLE_PARTS[idx % DEFAULT_SAMPLE_PARTS.length]!;
    const dest = DEFAULT_SAMPLE_DESTINATIONS[idx % DEFAULT_SAMPLE_DESTINATIONS.length]!;
    const perPallet = part.fillRule.piecesPerFullTrailer / part.fillRule.palletsPerFullTrailer;
    const pieces = Math.round(perPallet * ((idx % 2) + 0.5));
    return {
      Fecha: today,
      NoParte: part.code,
      Piezas: pieces,
      IdDestino: dest.id,
    };
  });

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catalogRows), 'Catalogo_Partes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(destRows), 'Destinos');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(typeRows), 'Tipos_Trailer');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(orderRows), 'Pedidos_Dia');

  const buffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

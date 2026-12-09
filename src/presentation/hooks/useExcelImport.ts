import { useState } from 'react';
import type { ExcelImportPreview } from '@application/dto';
import type { OrderImportMode } from '@application/use-cases';
import { buildSampleTemplateWorkbookBlob, container, recordChange } from '@presentation/gateway';
import { useCatalogStore } from '../stores/useCatalogStore';
import { usePlanStore } from '../stores/usePlanStore';

const MIME_BY_EXT: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  zip: 'application/zip',
};

/** MIME correcto según la extensión del nombre de archivo. */
export function mimeForFileName(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** Nombre del archivo del Plan del Día GM: "plan_del_dia_GM_YYYY-MM-DD.xlsx". */
export function gmDailyPlanFileName(isoDate: string): string {
  return `plan_del_dia_GM_${isoDate}.xlsx`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revocar después: si se revoca en el mismo tick, algunos navegadores
  // pierden el nombre/extensión y el archivo llega sin formato.
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Descarga bytes tal cual, con el MIME que corresponde a su extensión. */
export function downloadBytes(buffer: ArrayBuffer | Uint8Array, filename: string): void {
  downloadBlob(new Blob([buffer as BlobPart], { type: mimeForFileName(filename) }), filename);
}

export function useExcelImport() {
  const [preview, setPreview] = useState<ExcelImportPreview | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [importErrors, setImportErrors] = useState<ExcelImportPreview['errors']>([]);
  const setCatalogData = useCatalogStore((s) => s.setCatalogData);
  const orders = usePlanStore((s) => s.orders);
  const setOrders = usePlanStore((s) => s.setOrders);

  const parseFile = async (file: File) => {
    setIsParsing(true);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = await container.useCases.importFromExcel.preview(buffer);
      setPreview(parsed);
      setImportErrors(parsed.errors);
    } finally {
      setIsParsing(false);
    }
  };

  const applyImport = async (orderMode: OrderImportMode) => {
    if (!preview) return null;
    const result = await container.useCases.importFromExcel.applyImport({
      preview,
      existingOrders: orders,
      orderMode,
    });
    setCatalogData({
      parts: result.mergedParts,
      destinations: result.mergedDestinations,
      trailerTypes: result.mergedTrailerTypes,
    });
    setOrders(result.resultingOrders);
    recordChange({
      origin: 'plan-diario',
      action: 'EXCEL_IMPORTED',
      summary: `Excel importado: ${result.mergedParts.length} partes, ${result.resultingOrders.length} pedidos (${orderMode})`,
    });
    setImportErrors(result.errors);
    setPreview(null);
    return result;
  };

  const downloadTemplate = async () => {
    const blob = await buildSampleTemplateWorkbookBlob();
    downloadBlob(blob, 'carga_trailers_plantilla.xlsx');
  };

  const resetPreview = () => {
    setPreview(null);
  };

  return {
    preview,
    isParsing,
    importErrors,
    parseFile,
    applyImport,
    downloadTemplate,
    resetPreview,
  };
}

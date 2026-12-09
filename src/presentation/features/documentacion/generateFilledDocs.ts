import { loadLabelShipTime, saveLabelShipTime } from '@infrastructure/storage/LabelShipTimeRepository';
import { DOC_TEMPLATE_LABELS, getDocTemplateName, loadDocTemplate, type DocTemplateType } from '@infrastructure/storage/DocTemplateRepository';
import { buildPackingLists } from '@domain/shipping/PackingList';
import { docFileName } from '@domain/shipping/DocFileNames';
import { type TrailerInfo } from '@domain/shipping/TrailerInfo';
import { fillPackingListTemplate, loadGmCodeList, fillTaggedTemplate, templateHasTags, csvTemplateHasTags, fillCsvTemplate, loadGmLabelSpecs, loadTrailerInfo } from '@infrastructure/index';
import type { GmDailyPlanRow } from '@domain/shipping/GmDailyPlanRow';

export interface GeneratedFile {
  name: string;
  /** No. de envío (trailer) al que pertenece */
  invoiceNo: string;
  bytes: Uint8Array;
  downloaded: boolean;
  /** Datos que quedaron vacíos en este documento */
  missing: string[];
}

/** Nombre de archivo para un template: el original si existe, con extensión garantizada. */
export function templateFileName(destinationName: string, type: DocTemplateType): string {
  const original = getDocTemplateName(destinationName, type);
  const fallback = `${destinationName}_${DOC_TEMPLATE_LABELS[type]}`
    .replace(/\s+/g, '_')
    .toLowerCase();
  const name = original?.trim() || fallback;
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.xlsx`;
}

/** Hora estimada de llegada para las etiquetas (HHMM), guardada por destino */
export function defaultShipTime(destinationName: string): string {
  if (/potos|slp|san luis/i.test(destinationName)) return '1300';
  if (/silao/i.test(destinationName)) return '1100';
  return '1200';
}
export function loadShipTime(destinationName: string): string {
  return loadLabelShipTime(destinationName) ?? defaultShipTime(destinationName);
}
export function saveShipTime(destinationName: string, hhmm: string): void {
  saveLabelShipTime(destinationName, hhmm);
}
export const isCsvName = (n: string | null | undefined) => /\.csv$/i.test(n ?? '');

/**
 * Llena un template para todos los trailers (No. de envío) del plan de un destino.
 *  - Template con etiquetas {…}: se llena con las etiquetas (PL, CI, BOL, Etiquetas).
 *  - PL sin etiquetas: mapeo fijo del PL (N4, N5, fila 20…).
 *  - Otro documento sin etiquetas: copia por trailer sin llenar (con alarma).
 * null = no hay template cargado.
 */
export async function generateFilledDocs(args: {
  destinationName: string;
  type: DocTemplateType;
  planRows: GmDailyPlanRow[];
  planDate: string;
  catalogPiecesPerPallet: Record<string, number>;
  shipTime?: string;
  trailerInfo?: Record<string, TrailerInfo>;
}): Promise<{ files: GeneratedFile[]; invoices: string[]; unknownTags: string[]; hasLabelSpecs: boolean } | null> {
  const { destinationName, type, planRows, planDate, catalogPiecesPerPallet } = args;
  const buf = loadDocTemplate(destinationName, type);
  if (!buf) return null;
  const templateName = getDocTemplateName(destinationName, type);
  const isCsv = isCsvName(templateName);
  const tagged = isCsv ? csvTemplateHasTags(buf) : await templateHasTags(buf);
  const rawCopy = !tagged && type !== 'pl';
  const docs = buildPackingLists({
    rows: planRows,
    gmCodes: loadGmCodeList(),
    catalogPiecesPerPallet,
    destination: destinationName,
  });
  const now = new Date();
  // Fecha del embarque = fecha del plan seleccionado (yyyy-mm-dd), a mediodía para no brincar de día
  const [py, pm, pd] = planDate.split('-').map(Number);
  const shipDate = py && pm && pd ? new Date(py, pm - 1, pd, 12) : now;
  const labelSpecs = loadGmLabelSpecs();
  const fillOpts = { shipDate, shipTime: args.shipTime ?? loadShipTime(destinationName), labelSpecs };
  const unknown = new Set<string>();
  const files: GeneratedFile[] = [];
  for (const doc of docs) {
    let bytes: Uint8Array;
    const fileMissing = new Set<string>();
    const docOpts = { ...fillOpts, trailerInfo: args.trailerInfo?.[doc.invoiceNo] ?? loadTrailerInfo(doc.invoiceNo) };
    if (isCsv) {
      const res = fillCsvTemplate(buf, doc, now, docOpts);
      bytes = res.bytes;
      res.unknownTags.forEach((t) => unknown.add(t));
      res.missing.forEach((m) => fileMissing.add(m));
    } else if (rawCopy) {
      bytes = new Uint8Array(buf.slice(0));
      fileMissing.add('el template no tiene etiquetas {…}: salió sin llenar');
    } else if (tagged) {
      const res = await fillTaggedTemplate(buf, doc, now, docOpts);
      bytes = res.bytes;
      res.unknownTags.forEach((t) => unknown.add(t));
      res.missing.forEach((m) => fileMissing.add(m));
    } else {
      bytes = (await fillPackingListTemplate(buf, doc, now)).bytes;
      doc.missingData.forEach((p) => fileMissing.add(`tarimas o pesos de ${p}`));
    }
    files.push({
      name: docFileName(type, doc.invoiceNo, templateName),
      invoiceNo: doc.invoiceNo,
      bytes,
      downloaded: false,
      missing: Array.from(fileMissing),
    });
  }
  return {
    files,
    invoices: docs.map((d) => d.invoiceNo),
    unknownTags: Array.from(unknown),
    hasLabelSpecs: labelSpecs.length > 0,
  };
}

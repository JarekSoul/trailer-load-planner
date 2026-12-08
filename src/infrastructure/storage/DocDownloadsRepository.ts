/**
 * DocDownloadsRepository
 * Qué documentos (Etiquetas · PL · CI · BOL) ya se descargaron, por fecha del plan, destino,
 * tipo y No. de envío. Solo es informativo (palomitas): bajar otra vez siempre se puede.
 *
 * Key: tlp_doc_downloads_v1 → { [fecha]: { [destino]: { [tipo]: { [envío]: { at, count } } } } }
 */

import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';


export type DocType = 'etiquetas' | 'pl' | 'ci' | 'bol';

export interface DocDownloadEntry {
  /** ISO de la última descarga */
  at: string;
  /** Cuántas veces se bajó */
  count: number;
}

export type DestDocDownloads = Partial<Record<DocType, Record<string, DocDownloadEntry>>>;
type All = Record<string, Record<string, DestDocDownloads>>;

const STORAGE_KEY = 'tlp_doc_downloads_v1';

function loadAll(): All {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as All) : {};
  } catch {
    return {};
  }
}

export function getDocDownloads(planDate: string, destination: string): DestDocDownloads {
  return loadAll()[planDate]?.[destination] ?? {};
}

export function markDocDownloaded(
  planDate: string,
  destination: string,
  type: DocType,
  invoiceNo: string,
  now: Date = new Date(),
): void {
  try {
    const all = loadAll();
    const dest = ((all[planDate] ??= {})[destination] ??= {});
    const byInvoice = (dest[type] ??= {});
    const prev = byInvoice[invoiceNo];
    byInvoice[invoiceNo] = { at: now.toISOString(), count: (prev?.count ?? 0) + 1 };
    setItemOrThrow(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento: la palomita queda solo en pantalla */
  }
}

/** Documentos (tipo × envío) ya descargados contra el total esperado. */
export function docProgress(
  downloads: DestDocDownloads,
  types: DocType[],
  invoices: string[],
): { done: number; total: number } {
  let done = 0;
  for (const t of types) for (const inv of invoices) if (downloads[t]?.[inv]) done++;
  return { done, total: types.length * invoices.length };
}

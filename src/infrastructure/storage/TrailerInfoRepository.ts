/**
 * TrailerInfoRepository
 * Datos que se capturan a mano por trailer (No. de envío) para el BOL:
 * No. de caja, placas y No. de sello.
 */

import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';


export interface TrailerInfo {
  trailerNo?: string;
  plateNo?: string;
  sealNo?: string;
}

const STORAGE_KEY = 'tlp_trailer_info_v1';

function loadAll(): Record<string, TrailerInfo> {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, TrailerInfo>) : {};
  } catch {
    return {};
  }
}

export function loadTrailerInfo(invoiceNo: string): TrailerInfo {
  return loadAll()[invoiceNo.trim()] ?? {};
}

export function saveTrailerInfo(invoiceNo: string, info: TrailerInfo): void {
  try {
    const all = loadAll();
    all[invoiceNo.trim()] = info;
    setItemOrThrow(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento: se queda en memoria */
  }
}

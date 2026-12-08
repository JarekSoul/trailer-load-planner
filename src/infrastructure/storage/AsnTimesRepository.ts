/**
 * AsnTimesRepository
 * Hora REAL de salida de cada trailer para el ASN (se captura a mano, "HH:MM").
 * Key: tlp_asn_times_v1 → { [No. de envío]: "HH:MM" }
 */

import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';

const KEY = 'tlp_asn_times_v1';

function loadAll(): Record<string, string> {
  try {
    const raw = safeGetItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function loadAsnTime(invoiceNo: string): string {
  return loadAll()[invoiceNo.trim()] ?? '';
}

export function saveAsnTime(invoiceNo: string, time: string): void {
  try {
    const all = loadAll();
    if (time) all[invoiceNo.trim()] = time;
    else delete all[invoiceNo.trim()];
    setItemOrThrow(KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento: se queda en pantalla */
  }
}

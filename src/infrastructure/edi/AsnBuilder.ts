/**
 * AsnBuilder (infraestructura)
 * La construcción del ASN vive en `domain/shipping/AsnBuilder`; aquí queda solo la bitácora
 * de ASN generados (localStorage, para el acumulado). Se re-exporta todo para no cambiar imports.
 */

import type { PackingListDoc } from '@domain/shipping/PackingList';
import { resolveGmDestination } from '@domain/shipping/GmCodes';
import type { AsnLog, AsnLogEntry } from '@domain/shipping/AsnBuilder';
import { safeGetItem, safeSetItem } from '../storage/WorkStatePersistence';

export * from '@domain/shipping/AsnBuilder';

const LOG_KEY = 'tlp_asn_log_v1';

export function loadAsnLog(): AsnLog {
  try {
    const raw = safeGetItem(LOG_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as AsnLog) : {};
  } catch {
    return {};
  }
}

/** Anota (o actualiza) un envío generado. Idempotente por No. de envío. */
export function recordAsn(gmCode: string, partCode: string, entry: AsnLogEntry): void {
  try {
    const log = loadAsnLog();
    const list = ((log[gmCode] ??= {})[partCode] ??= []);
    const i = list.findIndex((e) => e.invoiceNo === entry.invoiceNo);
    if (i >= 0) list[i] = entry;
    else list.push(entry);
    safeSetItem(LOG_KEY, JSON.stringify(log));
  } catch {
    /* sin almacenamiento: el acumulado de la siguiente vez no verá este envío */
  }
}

/** Guarda en la bitácora las piezas de este ASN para el acumulado de los siguientes. */
export function logAsn(doc: PackingListDoc, planDate: string): void {
  for (const l of doc.lines) {
    const gm = resolveGmDestination(l.gmDestination ?? doc.destinations[0] ?? '').gmCode;
    recordAsn(gm, l.partCode, { invoiceNo: doc.invoiceNo, date: planDate, pieces: l.pieces });
  }
}

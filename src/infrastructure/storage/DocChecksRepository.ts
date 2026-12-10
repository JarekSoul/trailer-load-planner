/**
 * DocChecksRepository
 * Cuadritos marcables por envío en Documentación (EAS · Salida · ASN · Prisma). Solo visuales,
 * los marca Jarek a mano. Prisma aplica únicamente a destinos de Estados Unidos.
 *
 * Key: tlp_doc_checks_v1 → { [fecha]: { [destino]: { [envío]: { eas?, salida?, asn?, prisma? } } } }
 */

import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';


export type CheckKey = 'eas' | 'salida' | 'asn' | 'prisma';
export type InvoiceChecks = Partial<Record<CheckKey, boolean>>;
type All = Record<string, Record<string, Record<string, InvoiceChecks>>>;

const STORAGE_KEY = 'tlp_doc_checks_v1';

function loadAll(): All {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as All) : {};
  } catch {
    return {};
  }
}

export function getDocChecks(planDate: string, destination: string): Record<string, InvoiceChecks> {
  return loadAll()[planDate]?.[destination] ?? {};
}

export function setDocCheck(
  planDate: string,
  destination: string,
  invoiceNo: string,
  key: CheckKey,
  value: boolean,
): void {
  try {
    const all = loadAll();
    const inv = (((all[planDate] ??= {})[destination] ??= {})[invoiceNo] ??= {});
    inv[key] = value;
    setItemOrThrow(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento: el cuadrito queda solo en pantalla */
  }
}

/**
 * PackagingExceptionRepository
 * Excepciones de empaque de un solo uso (p. ej. tarimas de madera 42×30 en lugar de 56×25).
 * Se guardan por fecha de entrega y camión; el plan las aplica al generarse y las deja en sus renglones.
 * La llave empieza con `tlp_`, así que entra sola en los respaldos.
 */

import {
  findPackagingException,
  validateSplits,
  type PackagingException,
} from '@domain/shipping/PackagingException';
import { safeGetItem, setItemOrThrow } from './WorkStatePersistence';

const STORAGE_KEY = 'tlp_packaging_exceptions_v1';
/** Las excepciones viejas ya no sirven: el plan de ese día quedó guardado con ellas. */
const KEEP_DAYS = 90;

function loadAll(): PackagingException[] {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? (parsed as PackagingException[]).filter((e) => e && Array.isArray(e.splits) && validateSplits(e.splits) === null)
      : [];
  } catch {
    return [];
  }
}

export function loadPackagingExceptions(date: string): PackagingException[] {
  return loadAll().filter((e) => e.date === date);
}

/** Guarda (o reemplaza) la excepción de ese camión. Lanza si los renglones no son válidos. */
export function savePackagingException(ex: PackagingException): void {
  const problem = validateSplits(ex.splits);
  if (problem) throw new Error(problem);
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const rest = loadAll().filter(
    (e) => e.date >= cutoff && !findPackagingException([e], ex.date, ex.partCode, ex.gmDestination, ex.truckIndex),
  );
  setItemOrThrow(STORAGE_KEY, JSON.stringify([...rest, ex]));
}

export function removePackagingException(date: string, partCode: string, gmDestination: string, truckIndex: number): void {
  const rest = loadAll().filter((e) => !findPackagingException([e], date, partCode, gmDestination, truckIndex));
  setItemOrThrow(STORAGE_KEY, JSON.stringify(rest));
}

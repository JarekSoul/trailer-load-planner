/**
 * Delfor830 (guardado)
 * La lectura y las reglas puras viven en `domain/shipping/Delfor830`; aquí queda solo el guardado
 * en el navegador y lo que lo necesita. Se vuelve a exportar todo para no cambiar los imports.
 *
 * Delfor830
 * Lee los EDI DELFOR 830 (CSV de GM, uno por planta) y guarda, por planta + No. de parte,
 * los datos que necesita el ASN: PO, tipo de paquete, dock, STD, modelo y acumulado enviado.
 *
 * Formato: fila 1 = línea de control, fila 2 = encabezados, filas 3+ = datos.
 * Una parte repite renglones por semana de forecast; los datos del ASN son iguales en todos.
 */

import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';
import { applyCumUpdates, find830, parseDeljitCum, type Delfor830Entry } from '@domain/shipping/Delfor830';

export * from '@domain/shipping/Delfor830';

const STORAGE_KEY = 'tlp_delfor830_v1';

export function loadDelfor830(): Delfor830Entry[] {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as Delfor830Entry[]) : [];
  } catch {
    return [];
  }
}

export function saveDelfor830(entries: Delfor830Entry[]): void {
  setItemOrThrow(STORAGE_KEY, JSON.stringify(entries));
}

/** Toma el acumulado de uno o más DELJIT (EDI diario) y lo guarda. Devuelve cuántas partes tocó. */
export function captureCumFromDeljit(texts: string[]): number {
  const updates = texts.flatMap(parseDeljitCum);
  if (updates.length === 0) return 0;
  saveDelfor830(applyCumUpdates(loadDelfor830(), updates));
  return updates.length;
}

/**
 * Corrección manual del acumulado. Conserva fecha y demás datos del renglón; si la parte no
 * existía, la crea con la fecha dada. Un EDI con fecha igual o más nueva la vuelve a actualizar.
 */
export function setCumManual(plants: string[], partCode: string, qty: number, fallbackDate: string): Delfor830Entry[] {
  const plant = plants.find((p) => find830(loadDelfor830(), [p], partCode)) ?? plants[0];
  if (!plant) return loadDelfor830();
  const current = loadDelfor830();
  const prev = current.find((e) => e.plant === plant && e.partCode === partCode.trim());
  const date = prev?.cumDate || fallbackDate;
  const next = prev
    ? current.map((e) => (e === prev ? { ...e, cumQty: qty, cumDate: date } : e))
    : applyCumUpdates(current, [{ plant, partCode: partCode.trim(), cumQty: qty, cumDate: date }]);
  saveDelfor830(next);
  return next;
}

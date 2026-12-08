/**
 * LabelShipTimeRepository — hora de salida (HHMM) de las etiquetas, por destino.
 * Misma llave y mismo formato de siempre: `tlp_label_ship_time_v1` = { [destino]: "HHMM" }.
 */
import { safeGetItem, safeSetItem } from './WorkStatePersistence';

export const LABEL_SHIP_TIME_KEY = 'tlp_label_ship_time_v1';

function readAll(): Record<string, string> {
  try {
    const parsed = JSON.parse(safeGetItem(LABEL_SHIP_TIME_KEY) ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Hora guardada para el destino, o undefined si no hay. */
export function loadLabelShipTime(destinationName: string): string | undefined {
  return readAll()[destinationName];
}

export function saveLabelShipTime(destinationName: string, hhmm: string): void {
  const all = readAll();
  all[destinationName] = hhmm;
  safeSetItem(LABEL_SHIP_TIME_KEY, JSON.stringify(all));
}

/**
 * WeeklyRoutes — rutas que muestra el planeador semanal (Ronda 5, puro).
 *
 * Todas las rutas conocidas, haya o no demanda: las de las reglas de embarque
 * (GM_SHIPPING_RULES), las de los destinos GM conocidos (resolveGmDestination:
 * Auburn incluido), y las que salen de los datos de Jarek: destinos de
 * Documentación, lista de códigos, hoja Etiquetas, destinos del tablero que son GM,
 * demanda del EDI y camiones ya guardados. Sin repetir; el orden lo da sortRoutes en la UI.
 */

import { isKnownGmDestination, knownGmDestinations, resolveGmDestination } from '../shipping/GmCodes';
import { GM_SHIPPING_RULES } from '../shipping/GmShippingRules';

export interface KnownRouteSources {
  /** Nombres de destinos de la pestaña Documentación (tlp_doc_destinations_v1). */
  docDestinations?: string[];
  /** Lista de códigos GM (Destination KEY / DESTINO). */
  codeList?: Array<{ destinationKey: string; realDestination: string }>;
  /** Hoja Etiquetas. */
  labelSpecs?: Array<{ truckGroupKey: string }>;
  /** Nombres de destinos del tablero (tlp_destinations_v1): solo los que son GM. */
  boardDestinations?: string[];
  items?: Array<{ routeKey: string }>;
  trucks?: Array<{ routeKey: string }>;
}

const routeOf = (name: string): string => resolveGmDestination(name).truckGroupKey;
const isGmName = (name: string): boolean => isKnownGmDestination(name) || /^GM\b/i.test(name.trim());

export function knownRouteKeys(src: KnownRouteSources): string[] {
  const out: string[] = [];
  const add = (key: string | undefined) => {
    const k = key?.trim();
    if (k && !out.includes(k)) out.push(k);
  };
  GM_SHIPPING_RULES.forEach((r) => add(r.truckGroupKey));
  knownGmDestinations().forEach((m) => add(m.truckGroupKey));
  (src.docDestinations ?? []).forEach((n) => n.trim() && add(routeOf(n)));
  for (const e of src.codeList ?? []) {
    const dest = e.destinationKey || e.realDestination;
    if (dest?.trim()) add(routeOf(dest));
  }
  (src.labelSpecs ?? []).forEach((s) => add(s.truckGroupKey));
  (src.boardDestinations ?? []).forEach((n) => n.trim() && isGmName(n) && add(routeOf(n)));
  (src.items ?? []).forEach((it) => add(it.routeKey));
  (src.trucks ?? []).forEach((t) => add(t.routeKey));
  return out;
}

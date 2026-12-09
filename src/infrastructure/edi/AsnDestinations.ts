/**
 * AsnDestinations (guardado)
 * Los datos y reglas puras viven en `domain/shipping/AsnDestinations`; aquí queda solo leer y
 * guardar lo capturado. Se vuelve a exportar todo para no cambiar los imports.
 *
 * AsnDestinations
 * Datos por destino que el ASN necesita y que no vienen en el EDI: planta (Ship to),
 * SCAC, Carrier's Ref No y UOM. Vienen precargados de GM_SCAC_CODES_SCHEDULE y de los ASN de
 * ejemplo (Ramos y San Luis); lo que está vacío se captura desde la app y se guarda.
 */

import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';
import { DEFAULT_ASN_DESTINATIONS, type AsnDestConfig } from '@domain/shipping/AsnDestinations';

export * from '@domain/shipping/AsnDestinations';

const STORAGE_KEY = 'tlp_asn_destinations_v1';

export function loadAsnDestinations(): AsnDestConfig[] {
  let saved: Partial<AsnDestConfig>[] = [];
  try {
    const raw = safeGetItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) saved = parsed as Partial<AsnDestConfig>[];
  } catch {
    /* usa los valores por defecto */
  }
  // Solo pisan los valores guardados que no están vacíos (así un guardado viejo no borra los nuevos por defecto)
  return DEFAULT_ASN_DESTINATIONS.map((d) => {
    const mine = saved.find((s) => s.gmCode === d.gmCode) ?? {};
    const kept = Object.fromEntries(Object.entries(mine).filter(([k, v]) => k === 'gmCode' || (typeof v === 'string' ? v !== '' : v !== undefined)));
    return { ...d, ...kept, format: d.format };
  });
}

export function saveAsnDestinations(list: AsnDestConfig[]): void {
  setItemOrThrow(STORAGE_KEY, JSON.stringify(list));
}

/**
 * AsnDestinations
 * Datos por destino que el ASN necesita y que no vienen en el EDI: planta (Ship to),
 * SCAC, Carrier's Ref No y UOM. Vienen precargados de GM_SCAC_CODES_SCHEDULE y de los ASN de
 * ejemplo (Ramos y San Luis); lo que está vacío se captura desde la app y se guarda.
 */

import { resolveGmDestination } from './GmCodeListAdapter';
import { safeGetItem, setItemOrThrow } from '../storage/WorkStatePersistence';

export interface AsnDestConfig {
  /** gmCode del destino (GM, GM SILAO, GM BURTON MI…) */
  gmCode: string;
  label: string;
  /** Ship to Plant Code */
  plantCode: string;
  /** Otras plantas que pueden traer los datos del mismo destino en el 830 (Burton: 17177) */
  altPlants: string[];
  scac: string;
  carrierRef: string;
  /** Unidad de la pieza: EA, W… */
  uom: string;
  /** Transportation Method: M (terrestre) o E (express/paquetería) */
  method: string;
  /** Packaging Level Code ('' en el formato viejo de Burton) */
  packagingLevel: string;
  /** Dock por defecto (se usa cuando el 830 no trae uno real) */
  dock: string;
  /** Tipo de paquete por defecto (se usa cuando el 830 no trae la parte) */
  typeOfPackage: string;
  /** 'mgo' = DESADV MGOCSVFLAT (33 columnas); 'burton' = GMCSVFLAT (28 columnas, formato viejo) */
  format: 'mgo' | 'burton';
}

const D = (o: Partial<AsnDestConfig> & Pick<AsnDestConfig, 'gmCode' | 'label' | 'plantCode'>): AsnDestConfig => ({
  altPlants: [],
  scac: '',
  carrierRef: '',
  uom: '',
  method: 'M',
  packagingLevel: '4',
  dock: '',
  typeOfPackage: '',
  format: 'mgo',
  ...o,
});

/** Valores tomados de los ASN reales de cada destino (dic-2026). Carrier's Ref/SCAC de Burton y Fort Wayne cambian por envío. */
export const DEFAULT_ASN_DESTINATIONS: AsnDestConfig[] = [
  D({ gmCode: 'GM', label: 'Ramos', plantCode: '23765', scac: 'REGA', carrierRef: 'REGIO', uom: 'EA', dock: 'CEVA' }),
  D({ gmCode: 'GM SILAO', label: 'Silao', plantCode: '23005', scac: 'TLXA', carrierRef: 'LARMEX', uom: 'EA', method: 'E', dock: 'ANDROID', typeOfPackage: 'AHB57789' }),
  D({ gmCode: 'GM SAN LUIS P', label: 'San Luis Potosí', plantCode: '23773', scac: 'ALIA', carrierRef: 'AAMERICA', uom: 'W' }),
  D({ gmCode: 'GM ARLINGTON', label: 'Arlington', plantCode: '18008', scac: 'TRQV', carrierRef: '55282248', uom: 'EA', dock: 'VAA' }),
  D({ gmCode: 'GM FACTORY ZERO', label: 'Factory Zero', plantCode: '19019', scac: 'TYBS', carrierRef: 'TYASA', uom: 'EA', packagingLevel: '3', dock: 'AGW', typeOfPackage: '0000CART' }),
  D({ gmCode: 'GM SPRINGHILL', label: 'Springhill', plantCode: '22010', scac: 'TYBS', carrierRef: 'TYASA', uom: 'EA', dock: '70XVAA' }),
  D({ gmCode: 'GM BURTON MI', label: 'Burton', plantCode: '17177', altPlants: ['17798'], scac: 'ROCO', carrierRef: 'P114268', uom: 'EA', packagingLevel: '', dock: '7', typeOfPackage: '0000CART', format: 'burton' }),
  D({ gmCode: 'ORION', label: 'Orion', plantCode: '19017', scac: 'ATGW', carrierRef: 'FLENSA', uom: 'EA', method: 'E', dock: '3XXXX' }),
  D({ gmCode: 'GM FORT WAYNE', label: 'Fort Wayne', plantCode: '48075', scac: 'FEDX', uom: 'EA', method: 'E', dock: 'T2ANDRV', typeOfPackage: 'AHB57789' }),
  D({ gmCode: 'GM AUBURN HILLS', label: 'Auburn Hills', plantCode: '' }),
];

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

export function findAsnDestination(list: AsnDestConfig[], destinationName: string): AsnDestConfig | undefined {
  const gm = resolveGmDestination(destinationName).gmCode;
  return list.find((d) => d.gmCode === gm);
}

/** Campos que faltan capturar para poder armar el ASN de ese destino. */
export function missingAsnConfig(cfg: AsnDestConfig | undefined): string[] {
  if (!cfg) return ['destino sin configurar'];
  const out: string[] = [];
  if (!cfg.plantCode) out.push('planta (Ship to)');
  if (!cfg.scac) out.push('SCAC');
  if (!cfg.carrierRef) out.push("Carrier's Ref No");
  if (!cfg.uom) out.push('UOM');
  if (!cfg.method) out.push('método de transporte');
  return out;
}

/**
 * AsnDestinations
 * Datos por destino que el ASN necesita y que no vienen en el EDI: planta (Ship to),
 * SCAC, Carrier's Ref No y UOM. Vienen precargados de GM_SCAC_CODES_SCHEDULE y de los ASN de
 * ejemplo (Ramos y San Luis); lo que está vacío se captura desde la app y se guarda.
 */

import { resolveGmDestination } from './GmCodes';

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

import destinationsData from './data/asnDestinations.json';

/**
 * Valores tomados de los ASN reales de cada destino (dic-2026), en `data/asnDestinations.json`
 * (ahí se editan: planta, SCAC, Carrier's Ref, UOM, dock...). Lo que no aparece en el JSON toma
 * el valor por defecto de `D`. Carrier's Ref/SCAC de Burton y Fort Wayne cambian por envío.
 */
export const DEFAULT_ASN_DESTINATIONS: AsnDestConfig[] = (
  destinationsData as Array<Partial<AsnDestConfig> & Pick<AsnDestConfig, 'gmCode' | 'label' | 'plantCode'>>
).map(D);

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

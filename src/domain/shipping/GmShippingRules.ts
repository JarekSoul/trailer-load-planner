/**
 * GmShippingRules
 * Reglas de embarque por destino GM (fuente: especificaciones de Jarek, nov-2026).
 *
 *  - Piezas por tarima (por destino; Silao por terminación de No. de parte).
 *  - Capacidad del camión (tarimas / piezas) para destinos que se llenan completos.
 *  - Modo de carga: 'full' = camión completo · 'asOrdered' = solo lo que piden,
 *    aunque vaya medio lleno.
 *  - Si se puede adelantar demanda (sujeto a disponibilidad).
 *  - Transporte (camión / FedEx), unidad de envío (tarima / piezas) y notas (IDE).
 *  - Camiones esperados por día (SLP).
 *  - Carga suelta (looseLoad): el camión no tiene capacidad; normalmente no se
 *    llena y solo se cuenta el número de pallets enviados (Springhill / Factory Zero).
 *    Rutas 'asOrdered' o sin regla también son carga suelta (ver isLooseLoad).
 *
 * Estas reglas tienen prioridad sobre la lista de códigos y el catálogo para
 * piezas por tarima y capacidad de camión; si un destino no trae el dato aquí,
 * se usa lo de la lista de códigos / catálogo como antes.
 */

import { resolveGmDestination } from './GmCodes';

export type GmLoadMode = 'full' | 'asOrdered';
export type GmTransport = 'truck' | 'fedex';
export type GmShipUnit = 'pallet' | 'pieces';

export interface GmPartOverride {
  /** Terminación del No. de parte (ej. '56', '910') */
  suffix: string;
  piecesPerPallet: number;
  palletsPerTruck: number;
}

export interface GmShippingRule {
  /** truckGroupKey del destino (ver resolveGmDestination) */
  truckGroupKey: string;
  label: string;
  transport: GmTransport;
  loadMode: GmLoadMode;
  canAdvance: boolean;
  unit: GmShipUnit;
  /** Piezas por tarima para todos los números de parte del destino */
  piecesPerPallet?: number;
  /** Piezas por tarima por destino GM dentro de la misma ruta (Springhill / Factory Zero) */
  piecesPerPalletByDestination?: Record<string, number>;
  palletsPerTruck?: number;
  partOverrides?: GmPartOverride[];
  /**
   * Camión sin capacidad (carga suelta): normalmente no se llena; no hay % ni lleno ni
   * sobrecupo y todo lo que se pide cabe en el camión del día. Se muestra "N pallets enviados".
   */
  looseLoad?: boolean;
  /** Camiones esperados por día de la semana (0 = domingo … 6 = sábado) */
  trucksPerWeekday?: Partial<Record<number, number>>;
  notes?: string[];
}

export const GM_SHIPPING_RULES: GmShippingRule[] = [
  {
    truckGroupKey: 'SAN_LUIS_POTOSI',
    label: 'San Luis Potosí',
    transport: 'truck',
    loadMode: 'full',
    canAdvance: true,
    unit: 'pallet',
    piecesPerPallet: 25,
    palletsPerTruck: 56, // siempre 1400 pzs por camión
    trucksPerWeekday: { 1: 2, 2: 2, 3: 2, 4: 3, 5: 3 },
  },
  {
    truckGroupKey: 'RAMOS',
    label: 'Ramos Arizpe',
    transport: 'truck',
    loadMode: 'full',
    canAdvance: true,
    unit: 'pallet',
    piecesPerPallet: 24,
    palletsPerTruck: 32, // 768 pzs
    notes: ['IDE = CEVA'],
  },
  {
    truckGroupKey: 'SILAO',
    label: 'Silao',
    transport: 'truck',
    loadMode: 'full',
    canAdvance: true,
    unit: 'pallet',
    partOverrides: [
      { suffix: '56', piecesPerPallet: 24, palletsPerTruck: 22 }, // 528 pzs
      { suffix: '910', piecesPerPallet: 32, palletsPerTruck: 32 }, // 1024 pzs
      { suffix: '911', piecesPerPallet: 32, palletsPerTruck: 32 }, // 1024 pzs
    ],
  },
  {
    truckGroupKey: 'ARLINGTON',
    label: 'Arlington',
    transport: 'truck',
    loadMode: 'full',
    canAdvance: true,
    unit: 'pallet',
    piecesPerPallet: 24,
    palletsPerTruck: 32, // 768 pzs, una sola ruta
  },
  {
    truckGroupKey: 'SPRINGHILL_FACTORY_ZERO',
    label: 'Springhill / Factory Zero',
    transport: 'truck',
    loadMode: 'asOrdered',
    canAdvance: false,
    unit: 'pallet',
    looseLoad: true, // normalmente NO se llena: se cuenta el No. de pallets enviados
    piecesPerPalletByDestination: { 'GM SPRINGHILL': 18, 'GM FACTORY ZERO': 24 },
    notes: ['2 destinos, misma ruta / mismo camión'],
  },
  {
    truckGroupKey: 'FORT_WAYNE',
    label: 'Fort Wayne',
    transport: 'fedex',
    loadMode: 'asOrdered',
    canAdvance: true,
    unit: 'pallet',
  },
  {
    truckGroupKey: 'ORION',
    label: 'Orion',
    transport: 'fedex',
    loadMode: 'asOrdered',
    canAdvance: true,
    unit: 'pallet',
  },
  {
    truckGroupKey: 'BURTON',
    label: 'Burton',
    transport: 'fedex',
    loadMode: 'asOrdered',
    canAdvance: true,
    unit: 'pieces',
    notes: ['Planta de refacciones'],
  },
];

export function getShippingRule(gmDestination: string): GmShippingRule | undefined {
  if (!gmDestination?.trim()) return undefined;
  const key = resolveGmDestination(gmDestination).truckGroupKey;
  return GM_SHIPPING_RULES.find((r) => r.truckGroupKey === key);
}

export function partOverride(rule: GmShippingRule, partCode: string): GmPartOverride | undefined {
  const p = partCode.trim().toUpperCase();
  // la terminación más larga gana (ej. '910' antes que '10')
  return [...(rule.partOverrides ?? [])]
    .sort((a, b) => b.suffix.length - a.suffix.length)
    .find((o) => p.endsWith(o.suffix.toUpperCase()));
}

/** Piezas por tarima según las reglas del destino (undefined si la regla no lo define). */
export function rulePiecesPerPallet(partCode: string, gmDestination: string): number | undefined {
  const rule = getShippingRule(gmDestination);
  if (!rule) return undefined;
  const ov = partOverride(rule, partCode);
  if (ov) return ov.piecesPerPallet;
  if (rule.piecesPerPalletByDestination) {
    const gm = resolveGmDestination(gmDestination).gmCode;
    const v = rule.piecesPerPalletByDestination[gm];
    if (v) return v;
  }
  return rule.piecesPerPallet;
}

/** Piezas que llenan un camión (solo destinos de camión completo). */
export function ruleTruckCapacity(partCode: string, gmDestination: string): number | undefined {
  const rule = getShippingRule(gmDestination);
  if (!rule || rule.loadMode !== 'full') return undefined;
  const ov = partOverride(rule, partCode);
  if (ov) return ov.piecesPerPallet * ov.palletsPerTruck;
  if (rule.piecesPerPallet && rule.palletsPerTruck) return rule.piecesPerPallet * rule.palletsPerTruck;
  return undefined;
}

/** ¿La regla deja el camión sin capacidad? looseLoad, o solo lo que piden (asOrdered). */
const ruleIsLoose = (rule: GmShippingRule | undefined): boolean =>
  !rule || rule.looseLoad === true || rule.loadMode === 'asOrdered';

/**
 * ¿Es carga suelta (camión sin capacidad)? Acepta un destino GM ('GM SPRINGHILL'), una ruta
 * (truckGroupKey 'SPRINGHILL_FACTORY_ZERO') o un camión ({ routeKey }).
 *
 * Ronda 5: también toda ruta sin capacidad conocida — modo 'asOrdered' (Fort Wayne, Orion,
 * Burton) o sin regla (Auburn, destinos nuevos). No se inventan capacidades: se cuentan pallets.
 */
export function isLooseLoad(target: string | { routeKey: string }): boolean {
  const key = typeof target === 'string' ? target : target.routeKey;
  if (!key?.trim()) return false;
  const byRoute = GM_SHIPPING_RULES.find((r) => r.truckGroupKey === key);
  if (byRoute) return ruleIsLoose(byRoute);
  return ruleIsLoose(getShippingRule(key));
}

/** ¿Se permite adelantar demanda a este destino? (sin regla = sí, como antes) */
export function canAdvanceTo(gmDestination: string): boolean {
  return getShippingRule(gmDestination)?.canAdvance ?? true;
}

/** Camiones esperados en una fecha ISO (YYYY-MM-DD), si el destino lo define. */
export function expectedTrucksOn(gmDestination: string, isoDate: string): number | undefined {
  const rule = getShippingRule(gmDestination);
  if (!rule?.trucksPerWeekday) return undefined;
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  const wd = new Date(y, m - 1, d).getDay();
  return rule.trucksPerWeekday[wd];
}

/** Texto corto para la UI: "Camión completo · se puede adelantar" */
export function describeShippingRule(rule: GmShippingRule): string {
  const parts = [
    rule.transport === 'fedex' ? 'FedEx' : 'Camión',
    rule.looseLoad ? 'carga suelta (pallets enviados)' : rule.loadMode === 'full' ? 'camión completo' : 'solo lo que piden',
    rule.unit === 'pieces' ? 'por piezas' : 'por tarima',
    rule.canAdvance ? 'se puede adelantar' : 'sin adelanto',
  ];
  return parts.join(' · ');
}

/**
 * Precisión del envío por destino:
 *  - 'exact': se manda justo lo que piden → pallets completos + un pallet con el sobrante.
 *  - 'roundUp': solo pallets completos; nunca de menos y a lo más un pallet de más (Springhill).
 *  - 'standard': camión completo / redondeo normal de tarimas.
 */
export type ShipmentPrecision = 'exact' | 'roundUp' | 'standard';

const EXACT_DESTINATIONS = new Set(['GM BURTON MI', 'ORION', 'GM FORT WAYNE', 'GM FACTORY ZERO', 'GM AUBURN HILLS']);
const ROUND_UP_DESTINATIONS = new Set(['GM SPRINGHILL']);

export function shipmentPrecision(gmDestination: string): ShipmentPrecision {
  const gm = resolveGmDestination(gmDestination).gmCode.trim().toUpperCase();
  if (EXACT_DESTINATIONS.has(gm)) return 'exact';
  if (ROUND_UP_DESTINATIONS.has(gm)) return 'roundUp';
  return 'standard';
}

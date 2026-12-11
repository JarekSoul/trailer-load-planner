/**
 * GmCodes — reglas puras de los destinos GM y de la lista de códigos (sin archivos ni guardado).
 *
 * - `resolveGmDestination` & cía.: de un nombre de destino a su código GM, cliente, prefijo de
 *   factura y grupo de camión (Springhill y Factory Zero comparten camión).
 * - `findGmCodeEntry` / `unitPriceFor`: búsqueda de una parte en la lista de códigos ya leída.
 *
 * Leer el Excel de la lista (`parseGmCodeListFile`) y guardarla (`loadGmCodeList`) sigue en
 * `infrastructure/edi/GmCodeListAdapter`, que vuelve a exportar todo esto.
 */

export interface GmCodeEntry {
  easCode: string;
  partCode: string;
  lizhongCode: string;
  destinationKey: string;
  realDestination: string;
  /** Bloque del archivo: "Mexico" (arriba) o "Estados unidos" (abajo). Ausente en archivos sin bloques. */
  country?: 'MX' | 'US';
  /** Renglón del bloque "Burton" (service parts): solo lo usa Burton, con sus propios precios y códigos. */
  serviceParts?: 'BURTON';
  palletsPerTrailer?: number;
  piecesPerTrailer?: number;
  // ── Campos para el Resumen del día ──
  description?: string;
  piecesPerPallet?: number;
  /** Precio unitario por pieza (cambia cada mes) */
  unitPrice?: number;
  currency?: string;
  /** Peso neto (KG) por pallet */
  netKgPerPallet?: number;
  /** Peso bruto (KG) por pallet */
  grossKgPerPallet?: number;
}


export type GmCountry = 'MX' | 'US';
export type GmInvoicePrefix = 'GMS' | 'GMP' | 'GMM' | 'GMU';

export interface GmDestinationMapping {
  country: GmCountry;
  customerName: 'GMM' | 'GM LLC';
  customerCode: 'PT000118' | 'PT000117';
  gmCode: string;
  realDestination: string;
  invoicePrefix: GmInvoicePrefix;
  /** Group key for trailer sharing (Springhill & Factory Zero share the same truck) */
  truckGroupKey: string;
}

const DESTINATION_RULES: Array<{
  aliases: string[];
  mapping: GmDestinationMapping;
}> = [
  {
    aliases: ['GM SILAO', 'SILAO'],
    mapping: {
      country: 'MX',
      customerName: 'GMM',
      customerCode: 'PT000118',
      gmCode: 'GM SILAO',
      realDestination: 'SILAO',
      invoicePrefix: 'GMS',
      truckGroupKey: 'SILAO',
    },
  },
  {
    aliases: ['GM SAN LUIS P', 'GM SAN LUIS', 'SAN LUIS POTOSI', 'SAN LUIS P', 'SLP'],
    mapping: {
      country: 'MX',
      customerName: 'GMM',
      customerCode: 'PT000118',
      gmCode: 'GM SAN LUIS P',
      realDestination: 'SAN LUIS POTOSI',
      invoicePrefix: 'GMP',
      truckGroupKey: 'SAN_LUIS_POTOSI',
    },
  },
  {
    aliases: ['GM', 'RAMOS', 'RAMOS ARIZPE', 'GM RAMOS'],
    mapping: {
      country: 'MX',
      customerName: 'GMM',
      customerCode: 'PT000118',
      gmCode: 'GM',
      realDestination: 'RAMOS',
      invoicePrefix: 'GMM',
      truckGroupKey: 'RAMOS',
    },
  },
  {
    aliases: ['GM ARLINGTON', 'ARLINGTON'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM ARLINGTON',
      realDestination: 'ARLINGTON',
      invoicePrefix: 'GMU',
      truckGroupKey: 'ARLINGTON',
    },
  },
  {
    aliases: ['GM SPRINGHILL', 'SPRINGHILL', 'SPRING HILL'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM SPRINGHILL',
      realDestination: 'SPRINGHILL',
      invoicePrefix: 'GMU',
      truckGroupKey: 'SPRINGHILL_FACTORY_ZERO',
    },
  },
  {
    aliases: ['GM FACTORY ZERO', 'FACTORY ZERO'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM FACTORY ZERO',
      realDestination: 'FACTORY ZERO',
      invoicePrefix: 'GMU',
      truckGroupKey: 'SPRINGHILL_FACTORY_ZERO',
    },
  },
  {
    aliases: ['GM BURTON MI', 'GM BURTON', 'BURTON'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM BURTON MI',
      realDestination: 'BURTON',
      invoicePrefix: 'GMU',
      truckGroupKey: 'BURTON',
    },
  },
  {
    aliases: ['ORION', 'GM ORION'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'ORION',
      realDestination: 'ORION',
      invoicePrefix: 'GMU',
      truckGroupKey: 'ORION',
    },
  },
  {
    aliases: ['GM FORT WAYNE', 'FORT WAYNE', 'FORTWAYNE', 'FT WAYNE', 'GM FORTWAYNE'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM FORT WAYNE',
      realDestination: 'FORT WAYNE',
      invoicePrefix: 'GMU',
      truckGroupKey: 'FORT_WAYNE',
    },
  },
  {
    aliases: ['GM AUBURN HILLS', 'AUBURN', 'AUBURN HILLS'],
    mapping: {
      country: 'US',
      customerName: 'GM LLC',
      customerCode: 'PT000117',
      gmCode: 'GM AUBURN HILLS',
      realDestination: 'AUBURN',
      invoicePrefix: 'GMU',
      truckGroupKey: 'AUBURN',
    },
  },
];

function normalizeText(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function resolveGmDestination(destinationNameOrKey: string): GmDestinationMapping {
  const norm = normalizeText(destinationNameOrKey);

  // Exact alias match first
  for (const rule of DESTINATION_RULES) {
    if (rule.aliases.includes(norm)) {
      return rule.mapping;
    }
  }

  // Substring match (excluding generic "GM" so it doesn't swallow other GM plants)
  for (const rule of DESTINATION_RULES) {
    for (const alias of rule.aliases) {
      if (alias !== 'GM' && norm.includes(alias)) {
        return rule.mapping;
      }
    }
  }

  // Default fallback (US / GMU) if unknown destination
  const upper = norm || 'GM';
  return {
    country: 'US',
    customerName: 'GM LLC',
    customerCode: 'PT000117',
    gmCode: upper.startsWith('GM') ? upper : `GM ${upper}`,
    realDestination: upper,
    invoicePrefix: 'GMU',
    truckGroupKey: upper,
  };
}

/** Todos los destinos GM conocidos (en el orden de las reglas). */
export function knownGmDestinations(): GmDestinationMapping[] {
  return DESTINATION_RULES.map((r) => r.mapping);
}

/** ¿El nombre corresponde a un destino GM conocido (sin caer al destino genérico)? */
export function isKnownGmDestination(destinationNameOrKey: string): boolean {
  const gm = resolveGmDestination(destinationNameOrKey).gmCode;
  return DESTINATION_RULES.some((r) => r.mapping.gmCode === gm);
}

/** Destinos GM (gmCode) conocidos de una ruta, en el orden de las reglas (Springhill, Factory Zero…). */
/** Posición del destino en la tabla de reglas (para ordenar destinos que comparten camión). */
export function gmDestinationOrder(gmCode: string): number {
  const i = DESTINATION_RULES.findIndex((r) => r.mapping.gmCode === gmCode);
  return i < 0 ? DESTINATION_RULES.length : i;
}

export function gmDestinationsForRoute(truckGroupKey: string): string[] {
  return DESTINATION_RULES.filter((r) => r.mapping.truckGroupKey === truckGroupKey).map((r) => r.mapping.gmCode);
}

const isBurton = (destinationNameOrKey?: string): boolean =>
  !!destinationNameOrKey && resolveGmDestination(destinationNameOrKey).gmCode === 'GM BURTON MI';

/**
 * Entradas de la parte que aplican al destino. Burton usa primero su bloque "Burton" (service parts);
 * los demás destinos nunca ven ese bloque. Si el archivo trae bloques por país, solo las de ese país.
 */
function entriesForDestination(
  entries: GmCodeEntry[],
  partCode: string,
  destinationNameOrKey?: string,
): GmCodeEntry[] {
  const normPart = partCode.trim().toUpperCase();
  const all = entries.filter((e) => e.partCode.trim().toUpperCase() === normPart);
  if (isBurton(destinationNameOrKey)) {
    const service = all.filter((e) => e.serviceParts === 'BURTON');
    if (service.length > 0) return service;
  }
  const matches = all.filter((e) => !e.serviceParts);
  if (!destinationNameOrKey || !matches.some((e) => e.country)) return matches;
  const country = resolveGmDestination(destinationNameOrKey).country;
  return matches.filter((e) => e.country === country);
}

export function findGmCodeEntry(
  entries: GmCodeEntry[],
  partCode: string,
  destinationNameOrKey?: string,
): GmCodeEntry | undefined {
  const matches = entriesForDestination(entries, partCode, destinationNameOrKey);
  if (matches.length === 0) return undefined;
  if (matches.length === 1 || !destinationNameOrKey) return matches[0];

  const target = resolveGmDestination(destinationNameOrKey);
  const byDest = matches.find((e) => {
    const entryDest = resolveGmDestination(e.realDestination || e.destinationKey);
    return (
      entryDest.gmCode === target.gmCode ||
      entryDest.realDestination === target.realDestination
    );
  });

  return byDest ?? matches[0];
}

/**
 * Precio unitario para parte+destino. México usa el bloque de arriba y Estados Unidos el de abajo;
 * nunca toma prestado el precio del otro país (si falta, queda sin precio).
 */
export function unitPriceFor(
  entries: GmCodeEntry[],
  partCode: string,
  destinationNameOrKey?: string,
): number | undefined {
  const entry = findGmCodeEntry(entries, partCode, destinationNameOrKey);
  // Burton con lista de service parts: nunca toma prestado el precio normal.
  if (isBurton(destinationNameOrKey) && entries.some((e) => e.serviceParts) && !entry?.serviceParts) return undefined;
  if (entry?.unitPrice !== undefined) return entry.unitPrice;
  const normPart = partCode.trim().toUpperCase();
  const sectioned = entries.some((e) => e.country);
  if (sectioned) return undefined;
  return entries.find((e) => !e.serviceParts && e.partCode.trim().toUpperCase() === normPart && e.unitPrice !== undefined)
    ?.unitPrice;
}

/** Parte de la lista de códigos que aún no está en el catálogo de Reglas de llenado. */
export interface MissingPart {
  code: string;
  /** Código EAS (se usa como descripción). */
  description: string;
  palletsPerFullTrailer: number;
  piecesPerFullTrailer: number;
}

/**
 * Partes de la lista de códigos que no están en el catálogo. La regla de llenado sale de "Se llena con
 * X pallets / X piezas" (primera fila que la traiga); si ninguna la trae, la parte se omite (`skipped`)
 * en vez de inventar una regla.
 */
export function missingPartsFromCodeList(
  entries: GmCodeEntry[],
  existingCodes: string[],
): { parts: MissingPart[]; skipped: string[] } {
  const norm = (s: string) => s.trim().toUpperCase();
  const known = new Set(existingCodes.map(norm));
  const order: string[] = [];
  const byCode = new Map<string, GmCodeEntry[]>();
  for (const entry of entries) {
    const key = norm(entry.partCode);
    if (!key || known.has(key)) continue;
    if (!byCode.has(key)) {
      byCode.set(key, []);
      order.push(key);
    }
    byCode.get(key)!.push(entry);
  }
  const parts: MissingPart[] = [];
  const skipped: string[] = [];
  for (const key of order) {
    const rows = byCode.get(key)!;
    const withRule = rows.find((r) => (r.palletsPerTrailer ?? 0) > 0 && (r.piecesPerTrailer ?? 0) > 0);
    if (!withRule) {
      skipped.push(rows[0]!.partCode.trim());
      continue;
    }
    parts.push({
      code: rows[0]!.partCode.trim(),
      description: (rows.find((r) => r.easCode.trim())?.easCode ?? '').trim() || rows[0]!.partCode.trim(),
      palletsPerFullTrailer: withRule.palletsPerTrailer!,
      piecesPerFullTrailer: withRule.piecesPerTrailer!,
    });
  }
  return { parts, skipped };
}

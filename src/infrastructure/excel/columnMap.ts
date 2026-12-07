import type { ExcelColumnMapping } from '@application/dto';

export const DEFAULT_EXCEL_COLUMN_MAP: ExcelColumnMapping = {
  catalog: {
    partCode: 'NoParte',
    description: 'Descripcion',
    palletsPerTrailer: 'TarimasPorTrailer',
    piecesPerTrailer: 'PiezasPorTrailer',
    stackable: 'Apilable',
    lengthIn: 'LargoIn',
    widthIn: 'AnchoIn',
  },
  destinations: {
    id: 'IdDestino',
    name: 'Nombre',
    unloadOrder: 'OrdenDescarga',
  },
  trailerTypes: {
    id: 'IdTipo',
    name: 'Nombre',
    lengthIn: 'LargoIn',
    widthIn: 'AnchoIn',
    palletsWide: 'TarimasAncho',
    maxDestinations: 'MaxDestinos',
  },
  orders: {
    date: 'Fecha',
    partCode: 'NoParte',
    pieces: 'Piezas',
    destinationId: 'IdDestino',
  },
};

export function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function getMappedCell(
  row: Record<string, unknown>,
  expectedKey: string,
  aliases: string[] = [],
): unknown {
  const candidates = [expectedKey, ...aliases].map(normalizeHeader);
  for (const [rawKey, val] of Object.entries(row)) {
    if (candidates.includes(normalizeHeader(rawKey))) {
      return val;
    }
  }
  return undefined;
}

import { XLSX, loadXlsx } from './xlsxLoader';
import type { ExcelColumnMapping, ExcelImportPreview, ExcelRowError } from '@application/dto';
import type { ExcelWorkbookReader } from '@application/use-cases';
import type { Destination, PartNumber, TrailerType } from '@domain/entities';
import { DEFAULT_EXCEL_COLUMN_MAP, getMappedCell } from './columnMap';

const COLOR_PALETTE = [
  '#2563eb',
  '#16a34a',
  '#ea580c',
  '#9333ea',
  '#0891b2',
  '#db2777',
  '#ca8a04',
  '#4f46e5',
  '#059669',
  '#dc2626',
];

function colorForCode(code: string): string {
  let hash = 0;
  for (let i = 0; i < code.length; i++) {
    hash = (hash * 31 + code.charCodeAt(i)) >>> 0;
  }
  return COLOR_PALETTE[hash % COLOR_PALETTE.length] ?? '#2563eb';
}

function parseBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  const s = String(value ?? '')
    .trim()
    .toLowerCase();
  return s === 'si' || s === 'sí' || s === 'true' || s === '1' || s === 'yes' || s === 's';
}

function parseNum(value: unknown): number {
  if (typeof value === 'number') return value;
  const cleaned = String(value ?? '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

function parseExcelDate(value: unknown): string {
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${m}-${d}`;
    }
  }
  const s = String(value ?? '').trim();
  return s || new Date().toISOString().slice(0, 10);
}

export class ExcelWorkbookAdapter implements ExcelWorkbookReader {
  constructor(private readonly columnMap: ExcelColumnMapping = DEFAULT_EXCEL_COLUMN_MAP) {}

  async parseWorkbook(fileBuffer: ArrayBuffer): Promise<ExcelImportPreview> {
    await loadXlsx();
    const wb = XLSX.read(fileBuffer, { type: 'array' });
    const errors: ExcelRowError[] = [];
    const parts: PartNumber[] = [];
    const destinations: Destination[] = [];
    const trailerTypes: TrailerType[] = [];
    const orders: { date: string; partCode: string; pieces: number; destinationId: string }[] = [];

    const catalogSheet = wb.Sheets['Catalogo_Partes'];
    if (catalogSheet) {
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(catalogSheet);
      rows.forEach((row, index) => {
        const rowNum = index + 2;
        const code = String(
          getMappedCell(row, this.columnMap.catalog.partCode, ['NoParte', 'PartNumber', 'Codigo']) ?? '',
        ).trim();
        const description = String(
          getMappedCell(row, this.columnMap.catalog.description, ['Descripcion', 'Desc']) ?? '',
        ).trim();
        const palletsPerFullTrailer = parseNum(
          getMappedCell(row, this.columnMap.catalog.palletsPerTrailer, ['Tarimas']),
        );
        const piecesPerFullTrailer = parseNum(
          getMappedCell(row, this.columnMap.catalog.piecesPerTrailer, ['Piezas']),
        );
        const stackable = parseBool(
          getMappedCell(row, this.columnMap.catalog.stackable, ['Estibable']),
        );
        const lengthIn = parseNum(getMappedCell(row, this.columnMap.catalog.lengthIn));
        const widthIn = parseNum(getMappedCell(row, this.columnMap.catalog.widthIn));

        if (!code) {
          errors.push({ sheet: 'Catalogo_Partes', row: rowNum, message: 'Falta NoParte.' });
          return;
        }
        if (!Number.isFinite(palletsPerFullTrailer) || palletsPerFullTrailer <= 0) {
          errors.push({
            sheet: 'Catalogo_Partes',
            row: rowNum,
            message: `TarimasPorTrailer inválido para "${code}".`,
          });
          return;
        }
        if (!Number.isFinite(piecesPerFullTrailer) || piecesPerFullTrailer <= 0) {
          errors.push({
            sheet: 'Catalogo_Partes',
            row: rowNum,
            message: `PiezasPorTrailer inválido para "${code}".`,
          });
          return;
        }

        const overrideDims =
          Number.isFinite(lengthIn) && lengthIn > 0 && Number.isFinite(widthIn) && widthIn > 0
            ? { lengthIn, widthIn }
            : undefined;

        parts.push({
          code,
          description: description || code,
          color: colorForCode(code),
          fillRule: {
            palletsPerFullTrailer,
            piecesPerFullTrailer,
            stackable,
            overrideDims,
          },
        });
      });
    }

    const destSheet = wb.Sheets['Destinos'];
    if (destSheet) {
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(destSheet);
      rows.forEach((row, index) => {
        const rowNum = index + 2;
        const id = String(
          getMappedCell(row, this.columnMap.destinations.id, ['Id', 'Destino']) ?? '',
        ).trim();
        const name = String(
          getMappedCell(row, this.columnMap.destinations.name, ['Destino']) ?? id,
        ).trim();
        const unloadOrderRaw = parseNum(
          getMappedCell(row, this.columnMap.destinations.unloadOrder, ['Orden']),
        );

        if (!id) {
          errors.push({ sheet: 'Destinos', row: rowNum, message: 'Falta IdDestino.' });
          return;
        }

        destinations.push({
          id,
          name: name || id,
          unloadOrder: Number.isFinite(unloadOrderRaw) ? unloadOrderRaw : undefined,
        });
      });
    }

    const typesSheet = wb.Sheets['Tipos_Trailer'];
    if (typesSheet) {
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(typesSheet);
      rows.forEach((row, index) => {
        const rowNum = index + 2;
        const id = String(getMappedCell(row, this.columnMap.trailerTypes.id) ?? '').trim();
        const name = String(getMappedCell(row, this.columnMap.trailerTypes.name) ?? id).trim();
        const lengthIn = parseNum(getMappedCell(row, this.columnMap.trailerTypes.lengthIn));
        const widthIn = parseNum(getMappedCell(row, this.columnMap.trailerTypes.widthIn));
        const palletsWide = parseNum(getMappedCell(row, this.columnMap.trailerTypes.palletsWide));
        const maxDestinations = parseNum(
          getMappedCell(row, this.columnMap.trailerTypes.maxDestinations),
        );

        if (!id || !Number.isFinite(lengthIn) || lengthIn <= 0 || !Number.isFinite(widthIn) || widthIn <= 0) {
          errors.push({
            sheet: 'Tipos_Trailer',
            row: rowNum,
            message: 'Datos de tipo de trailer incompletos o inválidos.',
          });
          return;
        }

        trailerTypes.push({
          id,
          name: name || id,
          lengthIn,
          widthIn,
          palletsWide: Number.isFinite(palletsWide) && palletsWide > 0 ? Math.floor(palletsWide) : 2,
          maxDestinations:
            Number.isFinite(maxDestinations) && maxDestinations > 0
              ? Math.floor(maxDestinations)
              : 2,
        });
      });
    }

    const ordersSheet = wb.Sheets['Pedidos_Dia'];
    if (ordersSheet) {
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ordersSheet);
      rows.forEach((row, index) => {
        const rowNum = index + 2;
        const date = parseExcelDate(getMappedCell(row, this.columnMap.orders.date));
        const partCode = String(
          getMappedCell(row, this.columnMap.orders.partCode, ['Parte']) ?? '',
        ).trim();
        const pieces = parseNum(getMappedCell(row, this.columnMap.orders.pieces));
        const destinationId = String(
          getMappedCell(row, this.columnMap.orders.destinationId, ['Destino']) ?? '',
        ).trim();

        if (!partCode) {
          errors.push({ sheet: 'Pedidos_Dia', row: rowNum, message: 'Falta NoParte.' });
          return;
        }
        if (!destinationId) {
          errors.push({
            sheet: 'Pedidos_Dia',
            row: rowNum,
            message: `Falta IdDestino para "${partCode}".`,
          });
          return;
        }
        if (!Number.isFinite(pieces) || pieces < 0) {
          errors.push({
            sheet: 'Pedidos_Dia',
            row: rowNum,
            message: `Piezas negativas o inválidas para "${partCode}".`,
          });
          return;
        }

        orders.push({ date, partCode, pieces, destinationId });
      });
    }

    return { parts, destinations, trailerTypes, orders, errors };
  }
}

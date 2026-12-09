/**
 * EdiCsvAdapter
 * Parses DELJIT EDI files (.csv or .xlsm) and extracts today's orders.
 *
 * File structure:
 *   Row 0: metadata (DELJIT, ...)
 *   Row 1: column headers
 *   Rows 2+: data
 *
 * Columns used (by header name):
 *   Ship_To_Plant_Name  (K)  → destination name
 *   Part_Number         (Y)  → part code
 *   Forecast_Date       (AI) → "YYYYMMDD-HHMM"  (first 8 chars = date)
 *   Forecast_Qty        (AJ) → integer quantity
 */

import { XLSX, type WorkBook } from '../excel/xlsxLoader';
import type { EdiOrder } from '@domain/shipping/EdiOrder';
import {
  slugify, todayYYYYMMDD, upcomingPlanningDays, tomorrowYYYYMMDD, getWeekEndYYYYMMDD,
  type EdiParseResult, type EdiWeeklyOrder,
} from '@domain/shipping/EdiPlanning';
export * from '@domain/shipping/EdiPlanning';

// ── core parser ────────────────────────────────────────────────────────────

interface ParsedRow {
  ship_to_plant_name: string;
  part_number: string;
  forecast_date: string;
  forecast_qty: number;
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, '_');
}

function extractRowsFromWorkbook(wb: WorkBook, fileName: string): ParsedRow[] {
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error(`${fileName}: el archivo no contiene hojas`);

  const ws = wb.Sheets[sheetName];
  if (!ws) throw new Error(`${fileName}: hoja vacía`);

  // Convert to array-of-arrays; raw:false turns numbers into strings when needed
  const aoa: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

  if (aoa.length < 2) throw new Error(`${fileName}: el archivo no tiene encabezados`);

  // Row 0 = metadata row (DELJIT…), Row 1 = column headers (fallback to row 0 if needed)
  let headerRowIdx = 1;
  let headers = (aoa[1] as string[]).map(normalizeHeader);
  if (!headers.includes('part_number') && (aoa[0] as string[]).map(normalizeHeader).includes('part_number')) {
    headerRowIdx = 0;
    headers = (aoa[0] as string[]).map(normalizeHeader);
  }

  const colIdx = (name: string): number => {
    const idx = headers.indexOf(name);
    if (idx === -1) throw new Error(`${fileName}: columna "${name}" no encontrada`);
    return idx;
  };

  const iPlant = colIdx('ship_to_plant_name');
  const iPart  = colIdx('part_number');
  const iDate  = colIdx('forecast_date');
  const iQty   = colIdx('forecast_qty');

  const rows: ParsedRow[] = [];
  for (let r = headerRowIdx + 1; r < aoa.length; r++) {
    const row = aoa[r] as (string | number | undefined)[];
    const rawDate = String(row[iDate] ?? '').trim();
    const rawPart = String(row[iPart] ?? '').trim();
    const rawPlant = String(row[iPlant] ?? '').trim();
    const rawQty  = row[iQty];
    const qty = typeof rawQty === 'number' ? rawQty : parseInt(String(rawQty ?? '0'), 10);

    if (!rawDate || !rawPart || !rawPlant) continue; // blank row

    rows.push({
      ship_to_plant_name: rawPlant,
      part_number: rawPart,
      forecast_date: rawDate,
      forecast_qty: isNaN(qty) ? 0 : qty,
    });
  }

  return rows;
}

// ── public adapter ─────────────────────────────────────────────────────────

export interface ParseFileInput {
  fileName: string;
  /** ArrayBuffer for .xlsm / binary; use for all types */
  buffer: ArrayBuffer;
}

/**
 * Parse one or more EDI files and return aggregated orders for today.
 * @param files      Array of {fileName, buffer}
 * @param today      Override today's date as "YYYYMMDD" (useful in tests)
 * @param knownParts Set of known part codes (for warning generation)
 */
export function parseEdiFiles(
  files: ParseFileInput[],
  today = todayYYYYMMDD(),
  knownParts: Set<string> = new Set(),
): EdiParseResult {
  // Próximos días a planear. Viernes → sábado y lunes (el domingo se suma al lunes).
  const upcoming = upcomingPlanningDays(today);
  const dayForDate = new Map<string, string>();
  for (const u of upcoming) for (const inc of u.includes) dayForDate.set(inc, u.date);
  const lastUpcoming = upcoming[upcoming.length - 1]?.date ?? tomorrowYYYYMMDD(today);
  const calendarWeekEnd = getWeekEndYYYYMMDD(today);
  const weekEnd = lastUpcoming > calendarWeekEnd ? lastUpcoming : calendarWeekEnd;
  const result: EdiParseResult = {
    orders: [],
    tomorrowOrders: [],
    nextDay: upcoming[0]?.date ?? tomorrowYYYYMMDD(today),
    nextDayIncludes: upcoming[0]?.includes ?? [],
    upcomingDays: [],
    weeklyOrders: [],
    weekEnd,
    demandByDate: {},
    filesProcessed: 0,
    rowsFound: 0,
    rowsSkipped: 0,
    unknownParts: [],
    errors: [],
  };

  // Accumulator: key = "partCode|||destinationId"
  const acc = new Map<string, EdiOrder>();
  // Acumulador por día a planear: date → (key → order)
  const upcomingAcc = new Map<string, Map<string, EdiOrder>>();
  for (const u of upcoming) upcomingAcc.set(u.date, new Map());
  const weeklyAcc = new Map<string, { order: EdiWeeklyOrder; dateSet: Set<string> }>();

  for (const file of files) {
    try {
      const isCsv = file.fileName.toLowerCase().endsWith('.csv');
      const wb = isCsv
        ? XLSX.read(new TextDecoder('utf-8').decode(file.buffer), { type: 'string' })
        : XLSX.read(file.buffer, { type: 'array' });
      const rows = extractRowsFromWorkbook(wb, file.fileName);
      result.filesProcessed++;

      for (const row of rows) {
        // Date filter: first 8 chars of forecast_date
        const dateStr = row.forecast_date.substring(0, 8);
        const isToday = dateStr === today;
        const upcomingDay = dayForDate.get(dateStr);
        const isTomorrow = upcomingDay !== undefined;
        const isLaterThisWeek = dateStr > today && dateStr <= weekEnd;

        if (row.forecast_qty > 0 && /^\d{8}$/.test(dateStr)) {
          const destName = row.ship_to_plant_name;
          (result.demandByDate[dateStr] ??= []).push({
            partCode: row.part_number,
            destinationName: destName,
            destinationId: slugify(destName),
            pieces: row.forecast_qty,
          });
        }

        if (!isToday && !isTomorrow && !isLaterThisWeek) continue;

        if (row.forecast_qty <= 0) {
          if (isToday) result.rowsSkipped++;
          continue;
        }

        const partCode = row.part_number;
        const destinationName = row.ship_to_plant_name;
        const destinationId = slugify(destinationName);
        const key = `${partCode}|||${destinationId}`;

        if (isToday) {
          result.rowsFound++;
          const existing = acc.get(key);
          if (existing) {
            existing.pieces += row.forecast_qty;
          } else {
            acc.set(key, { partCode, destinationName, destinationId, pieces: row.forecast_qty });
          }
        } else {
          if (isTomorrow) {
            const dayAcc = upcomingAcc.get(upcomingDay)!;
            const existingTom = dayAcc.get(key);
            if (existingTom) {
              existingTom.pieces += row.forecast_qty;
            } else {
              dayAcc.set(key, {
                partCode,
                destinationName,
                destinationId,
                pieces: row.forecast_qty,
              });
            }
          }
          if (isLaterThisWeek) {
            const existingWeekly = weeklyAcc.get(key);
            if (existingWeekly) {
              existingWeekly.order.pieces += row.forecast_qty;
              existingWeekly.dateSet.add(dateStr);
            } else {
              weeklyAcc.set(key, {
                order: {
                  partCode,
                  destinationName,
                  destinationId,
                  pieces: row.forecast_qty,
                  dates: [],
                },
                dateSet: new Set([dateStr]),
              });
            }
          }
        }
      }
    } catch (err) {
      result.errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  result.orders = Array.from(acc.values());
  result.upcomingDays = upcoming.map((u) => ({
    date: u.date,
    includes: u.includes,
    orders: Array.from(upcomingAcc.get(u.date)!.values()),
  }));
  result.tomorrowOrders = result.upcomingDays[0]?.orders ?? [];
  result.weeklyOrders = Array.from(weeklyAcc.values()).map(({ order, dateSet }) => ({
    ...order,
    dates: Array.from(dateSet).sort(),
  }));

  // Identify unknown parts (warning only — we still include them)
  if (knownParts.size > 0) {
    const seen = new Set<string>();
    for (const order of [...result.orders, ...result.weeklyOrders]) {
      if (!knownParts.has(order.partCode) && !seen.has(order.partCode)) {
        result.unknownParts.push(order.partCode);
        seen.add(order.partCode);
      }
    }
  }

  return result;
}

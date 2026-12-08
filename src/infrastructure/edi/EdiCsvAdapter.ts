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

import * as XLSX from 'xlsx';

export interface EdiOrder {
  partCode: string;
  destinationName: string;
  destinationId: string;
  pieces: number;
}

export interface EdiWeeklyOrder extends EdiOrder {
  dates: string[]; // sorted YYYYMMDD dates in the remaining week
}

export interface EdiParseResult {
  orders: EdiOrder[];
  tomorrowOrders: EdiOrder[];     // orders for the FIRST upcoming planning day
  nextDay: string;                // YYYYMMDD of the first upcoming planning day
  nextDayIncludes: string[];      // YYYYMMDD dates folded into the first upcoming day
  /** Próximos días a planear (viernes → sábado y lunes; el domingo se suma al lunes) */
  upcomingDays: UpcomingPlanningDay[];
  weeklyOrders: EdiWeeklyOrder[]; // remaining days (today < date <= max(Sunday, next planning day))
  weekEnd: string;                // YYYYMMDD of the last day included in weeklyOrders
  /** Demanda cruda por fecha YYYYMMDD: todas las fechas de los archivos, sin agrupar, piezas > 0 */
  demandByDate: Record<string, EdiOrder[]>;
  filesProcessed: number;
  rowsFound: number;      // rows that matched today's date
  rowsSkipped: number;    // rows with parse errors / zero qty
  unknownParts: string[]; // part codes not in catalog (warning only)
  errors: string[];       // per-file errors
}

export interface UpcomingPlanningDay {
  /** YYYYMMDD del día a planear */
  date: string;
  /** Fechas del EDI que se suman a este día (ej. lunes = domingo + lunes) */
  includes: string[];
  /** Demanda original del EDI para este día */
  orders: EdiOrder[];
}

// ── helpers ────────────────────────────────────────────────────────────────

/** Convert a plant name to a slug id: lowercase, NFD-normalised, no diacritics */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Today as "YYYYMMDD" in local time */
export function todayYYYYMMDD(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/** Tomorrow as "YYYYMMDD" relative to today */
export function tomorrowYYYYMMDD(today: string = todayYYYYMMDD()): string {
  if (today.length !== 8) return today;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(4, 6)) - 1;
  const day = Number(today.slice(6, 8));
  const next = new Date(y, m, day + 1);
  const ny = next.getFullYear();
  const nm = String(next.getMonth() + 1).padStart(2, '0');
  const nd = String(next.getDate()).padStart(2, '0');
  return `${ny}${nm}${nd}`;
}

function addDaysYYYYMMDD(date: string, days: number): string {
  if (date.length !== 8) return date;
  const d = new Date(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)) + days);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function dayOfWeek(date: string): number {
  return new Date(
    Number(date.slice(0, 4)),
    Number(date.slice(4, 6)) - 1,
    Number(date.slice(6, 8)),
  ).getDay(); // 0=Dom ... 5=Vie, 6=Sáb
}

/**
 * Próximos días de planeación con las fechas del EDI que absorbe cada uno:
 *   lun–jue → [mañana]
 *   viernes → [sábado], [domingo + lunes]
 *   sábado  → [domingo + lunes]
 *   domingo → [lunes]
 * El domingo no se planea: su demanda se suma al lunes.
 */
export function upcomingPlanningDays(
  today: string = todayYYYYMMDD(),
): Array<{ date: string; includes: string[] }> {
  if (today.length !== 8) return [];
  const dow = dayOfWeek(today);
  const d = (n: number) => addDaysYYYYMMDD(today, n);
  if (dow === 5) {
    return [
      { date: d(1), includes: [d(1)] },
      { date: d(3), includes: [d(2), d(3)] },
    ];
  }
  if (dow === 6) return [{ date: d(2), includes: [d(1), d(2)] }];
  return [{ date: d(1), includes: [d(1)] }];
}

/** Primer día de planeación siguiente ("YYYYMMDD"): vie → sáb, sáb → lun, resto → mañana. */
export function nextPlanningDayYYYYMMDD(today: string = todayYYYYMMDD()): string {
  return upcomingPlanningDays(today)[0]?.date ?? today;
}

/** Último día de planeación siguiente ("YYYYMMDD"): vie → lun. */
export function lastUpcomingPlanningDayYYYYMMDD(today: string = todayYYYYMMDD()): string {
  const days = upcomingPlanningDays(today);
  return days[days.length - 1]?.date ?? today;
}

/** End of the current Monday-Sunday week as "YYYYMMDD" */
export function getWeekEndYYYYMMDD(today: string): string {
  if (today.length !== 8) return today;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(4, 6)) - 1;
  const day = Number(today.slice(6, 8));
  const date = new Date(y, m, day);
  const dayOfWeek = (date.getDay() + 6) % 7; // Monday=0 ... Sunday=6
  const daysUntilSunday = 6 - dayOfWeek;
  const end = new Date(y, m, day + daysUntilSunday);
  const ey = end.getFullYear();
  const em = String(end.getMonth() + 1).padStart(2, '0');
  const ed = String(end.getDate()).padStart(2, '0');
  return `${ey}${em}${ed}`;
}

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

function extractRowsFromWorkbook(wb: XLSX.WorkBook, fileName: string): ParsedRow[] {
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

/**
 * Computes tomorrow's effective orders taking into account today's shortfalls (carryover)
 * or advances:
 *   tomorrowNet = max(0, origToday + origTomorrow - sentToday)
 */
export function computeTomorrowOrdersWithCarryover(
  originalToday: EdiOrder[],
  originalTomorrow: EdiOrder[],
  sentToday: EdiOrder[],
): EdiOrder[] {
  const keys = new Set<string>();
  const meta = new Map<string, { partCode: string; destinationId: string; destinationName: string }>();
  const todayMap = new Map<string, number>();
  const tomorrowMap = new Map<string, number>();
  const sentMap = new Map<string, number>();

  const register = (list: EdiOrder[], target: Map<string, number>) => {
    for (const o of list) {
      const key = `${o.partCode}|||${o.destinationId}`;
      keys.add(key);
      if (!meta.has(key)) {
        meta.set(key, {
          partCode: o.partCode,
          destinationId: o.destinationId,
          destinationName: o.destinationName,
        });
      }
      target.set(key, (target.get(key) ?? 0) + o.pieces);
    }
  };

  register(originalToday, todayMap);
  register(originalTomorrow, tomorrowMap);
  register(sentToday, sentMap);

  const result: EdiOrder[] = [];
  for (const key of keys) {
    const origToday = todayMap.get(key) ?? 0;
    const origTom = tomorrowMap.get(key) ?? 0;
    const sent = sentMap.get(key) ?? 0;
    const netTomorrow = Math.max(0, origToday + origTom - sent);
    if (netTomorrow > 0) {
      const info = meta.get(key)!;
      result.push({
        partCode: info.partCode,
        destinationId: info.destinationId,
        destinationName: info.destinationName,
        pieces: netTomorrow,
      });
    }
  }

  return result;
}

/**
 * Pedidos netos para un día próximo encadenando sobrantes/adelantos:
 *   arrastre = demandaHoy − enviadoHoy
 *   para cada día próximo (en orden): necesario = arrastre + demanda(día)
 *     · si es el día objetivo → se regresa lo necesario (> 0)
 *     · si no → arrastre = necesario − enviado(día)  (no planeado = 0 enviado)
 *
 * Los pedidos se emparejan por No. parte + destino (normalizado con `destinationKey`,
 * ya que el plan guardado trae el código GM y el EDI el nombre de planta).
 */
export function computeUpcomingDayOrders(params: {
  originalToday: EdiOrder[];
  sentToday: EdiOrder[];
  upcomingDays: Array<{ date: string; orders: EdiOrder[] }>;
  /** Lo enviado en días próximos ya planeados (YYYYMMDD → pedidos). Sin entrada = no se embarcó. */
  sentByDate: Record<string, EdiOrder[] | undefined>;
  targetDate: string;
  destinationKey?: (destinationName: string) => string;
}): EdiOrder[] {
  const destKey = params.destinationKey ?? ((n: string) => slugify(n));
  const meta = new Map<string, Omit<EdiOrder, 'pieces'>>();
  const keyOf = (o: EdiOrder) => `${o.partCode.trim().toUpperCase()}|||${destKey(o.destinationName || o.destinationId)}`;

  const add = (target: Map<string, number>, list: EdiOrder[], sign: 1 | -1, remember: boolean) => {
    for (const o of list) {
      const k = keyOf(o);
      if (remember && !meta.has(k)) {
        meta.set(k, { partCode: o.partCode, destinationId: o.destinationId, destinationName: o.destinationName });
      }
      target.set(k, (target.get(k) ?? 0) + sign * o.pieces);
    }
  };

  const carry = new Map<string, number>();
  add(carry, params.originalToday, 1, true);
  add(carry, params.sentToday, -1, false);

  for (const day of params.upcomingDays) {
    add(carry, day.orders, 1, true);
    if (day.date === params.targetDate) {
      const out: EdiOrder[] = [];
      for (const [k, pieces] of carry) {
        const info = meta.get(k);
        if (pieces > 0 && info) out.push({ ...info, pieces });
      }
      return out;
    }
    add(carry, params.sentByDate[day.date] ?? [], -1, false);
  }
  return [];
}

/**
 * XlsxTemplateEngine
 * Llena templates .xlsx editando su XML directamente (JSZip), para no perder nada del
 * formato original (formas dibujadas como la línea de firma, estilos, configuración de
 * impresión). ExcelJS reescribe el archivo y pierde las formas, por eso no se usa aquí.
 *
 * Qué hace fillSheetTemplate:
 *  - Escribe celdas sueltas (encabezado / pie) conservando su estilo.
 *  - Repite la fila de datos del template una vez por línea, copiando estilo, alto,
 *    celdas combinadas, textos fijos y fórmulas de esa fila (re-apuntadas a la nueva fila).
 *  - Recorre hacia abajo todo lo que está debajo (subtotales, leyendas, firma y dibujos).
 *  - Las fórmulas del pie que apuntaban a la fila de datos (=G19, =A20*I20) pasan a sumar
 *    todas las filas de datos (SUM / SUMPRODUCT).
 *  - Calcula valores en caché para vistas previas y pide a Excel recalcular al abrir.
 */

import type JSZip from 'jszip';

// ─── Utilidades de XML / celdas ───────────────────────────────────────────────

export function colToNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numToCol(n: number): string {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Serial de Excel (sistema 1900) para una fecha local, sin hora. */
export function excelDateSerial(d: Date): number {
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((utc - Date.UTC(1899, 11, 30)) / 86400000);
}

export interface Cell {
  col: string;
  attrs: string; // atributos sin r=
  inner: string | null; // null = autocerrada
}

export interface Row {
  r: number;
  attrs: string; // atributos sin r=
  cells: Cell[];
}

const ROW_RE = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
const CELL_RE = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

export function stripAttr(attrs: string, name: string): string {
  return attrs.replace(new RegExp(`\\s${name}="[^"]*"`), '');
}

export function getAttr(attrs: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1];
}

export function parseRows(sheetData: string): Row[] {
  const rows: Row[] = [];
  for (const m of sheetData.matchAll(ROW_RE)) {
    const attrs = m[1] ?? '';
    const r = Number(getAttr(attrs, 'r'));
    const cells: Cell[] = [];
    for (const c of (m[2] ?? '').matchAll(CELL_RE)) {
      const cAttrs = c[1] ?? '';
      const ref = getAttr(cAttrs, 'r') ?? '';
      cells.push({
        col: ref.replace(/\d+/g, ''),
        attrs: stripAttr(cAttrs, 'r'),
        inner: c[2] === undefined ? null : c[2],
      });
    }
    rows.push({ r, attrs: stripAttr(attrs, 'r'), cells });
  }
  return rows;
}

export function serializeRow(row: Row): string {
  const cells = row.cells
    .map((c) => {
      const open = `<c r="${c.col}${row.r}"${c.attrs}`;
      return c.inner === null ? `${open}/>` : `${open}>${c.inner}</c>`;
    })
    .join('');
  // spans se recalcula / se omite: es opcional y Excel lo regenera
  const attrs = stripAttr(row.attrs, 'spans');
  return cells ? `<row r="${row.r}"${attrs}>${cells}</row>` : `<row r="${row.r}"${attrs}/>`;
}

/** Desplaza referencias de celda (A21, $N$22) con fila >= fromRow. */
export function shiftRefs(formula: string, fromRow: number, delta: number): string {
  if (!delta) return formula;
  return formula.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g, (all, d1, col, d2, row) => {
    const n = Number(row);
    return n >= fromRow ? `${d1}${col}${d2}${n + delta}` : all;
  });
}

export function shiftRange(ref: string, fromRow: number, delta: number): string {
  return ref
    .split(':')
    .map((p) => {
      const m = /^([A-Z]+)(\d+)$/.exec(p);
      if (!m) return p;
      const n = Number(m[2]);
      return n >= fromRow ? `${m[1]}${n + delta}` : p;
    })
    .join(':');
}

export function setCellAttr(attrs: string, name: string, value: string | null): string {
  const without = stripAttr(attrs, name);
  return value === null ? without : `${without} ${name}="${value}"`;
}

export function numberCell(c: Cell | undefined, col: string, value: number | null): Cell {
  const attrs = setCellAttr(c?.attrs ?? '', 't', null);
  return value === null || !Number.isFinite(value)
    ? { col, attrs, inner: null }
    : { col, attrs, inner: `<v>${value}</v>` };
}

export function textCell(c: Cell | undefined, col: string, text: string): Cell {
  const attrs = setCellAttr(c?.attrs ?? '', 't', 'inlineStr');
  return { col, attrs, inner: `<is><t xml:space="preserve">${escapeXml(text)}</t></is>` };
}

export function formulaCell(c: Cell | undefined, col: string, formula: string, cached: number | null): Cell {
  const attrs = setCellAttr(c?.attrs ?? '', 't', null);
  const v = cached !== null && Number.isFinite(cached) ? `<v>${cached}</v>` : '';
  return { col, attrs, inner: `<f>${escapeXml(formula)}</f>${v}` };
}

export function upsertCell(row: Row, cell: Cell): void {
  const idx = row.cells.findIndex((c) => c.col === cell.col);
  if (idx >= 0) row.cells[idx] = cell;
  else {
    row.cells.push(cell);
    row.cells.sort((a, b) => colToNum(a.col) - colToNum(b.col));
  }
}

export function readSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const out: string[] = [];
  for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const texts = Array.from((m[1] ?? '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((t) => t[1] ?? '');
    out.push(unescapeXml(texts.join('')));
  }
  return out;
}

export function cellText(c: Cell, shared: string[]): string {
  if (c.inner === null) return '';
  const t = getAttr(c.attrs, 't');
  if (t === 's') {
    const v = /<v>([\s\S]*?)<\/v>/.exec(c.inner)?.[1];
    return v !== undefined ? shared[Number(v)] ?? '' : '';
  }
  if (t === 'inlineStr') {
    return unescapeXml(Array.from(c.inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((x) => x[1]).join(''));
  }
  return unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(c.inner)?.[1] ?? '');
}

/** Ruta de la hoja N (0-based) siguiendo workbook.xml → rels. */
export async function sheetPath(zip: JSZip, index: number): Promise<string> {
  const wb = (await zip.file('xl/workbook.xml')?.async('string')) ?? '';
  const rels = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) ?? '';
  const sheets = Array.from(wb.matchAll(/<sheet\b[^>]*?r:id="([^"]+)"[^>]*\/>/g)).map((m) => m[1]);
  const rid = sheets[index];
  if (rid) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`).exec(rels)?.[0];
    const target = rel ? getAttr(` ${rel.slice(13)}`, 'Target') : undefined;
    if (target) return target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  return 'xl/worksheets/sheet1.xml';
}

export function relsPathFor(path: string): string {
  const i = path.lastIndexOf('/');
  return `${path.slice(0, i)}/_rels/${path.slice(i + 1)}.rels`;
}

export function resolveRelTarget(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}


// ─── Motor genérico ───────────────────────────────────────────────────────────

/** Valor a escribir: número, texto, fecha (serial Excel, conserva formato), o vacío */
export type { CellInput } from '@domain/shipping/DocTags';
import type { CellInput } from '@domain/shipping/DocTags';

export interface SheetFillSpec {
  sheetIndex?: number;
  /** Fila de datos del template (la que se repite por línea) */
  dataRow: number;
  /** Una entrada por línea: columna → valor. Columnas sin valor conservan lo del template. */
  lines: Array<Record<string, CellInput>>;
  /** Celdas fuera del área de datos, en coordenadas del TEMPLATE (las de abajo se recorren solas) */
  cells?: Record<string, CellInput>;
  /** Combinaciones fijas por fila de datos; si no se da, se copian las de la fila del template */
  dataMerges?: ReadonlyArray<readonly [string, string]>;
  /** Columnas del template de la fila de datos que se vacían si la línea no trae valor */
  clearUnassigned?: boolean;
}

export interface SheetFillResult {
  bytes: Uint8Array;
  firstDataRow: number;
  lastDataRow: number;
  /** Primera fila del pie (ya recorrida) */
  footerRow: number;
}

export interface TemplateCell {
  ref: string;
  col: string;
  row: number;
  text: string;
  /** La celda es fórmula (su texto es solo el valor en caché) */
  formula: boolean;
}

async function loadZip(template: ArrayBuffer | Uint8Array): Promise<JSZip> {
  // jszip se descarga solo cuando se llena un template (no va en el paquete inicial).
  const { default: JSZipLib } = await import('jszip');
  return JSZipLib.loadAsync(template).catch(() => {
    throw new Error('El template debe ser .xlsx o .xlsm (el formato .xls viejo no se puede llenar).');
  });
}

/** Lee el texto de todas las celdas con contenido de la hoja (para buscar etiquetas). */
export async function readTemplateCells(
  template: ArrayBuffer | Uint8Array,
  sheetIndex = 0,
): Promise<TemplateCell[]> {
  const zip = await loadZip(template);
  const path = await sheetPath(zip, sheetIndex);
  const xml = (await zip.file(path)?.async('string')) ?? '';
  const shared = readSharedStrings((await zip.file('xl/sharedStrings.xml')?.async('string')) ?? null);
  const sd = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml);
  const out: TemplateCell[] = [];
  for (const row of parseRows(sd?.[1] ?? '')) {
    for (const c of row.cells) {
      const text = cellText(c, shared);
      if (text !== '') {
        out.push({ ref: `${c.col}${row.r}`, col: c.col, row: row.r, text, formula: /<f\b/.test(c.inner ?? '') });
      }
    }
  }
  return out;
}

const FORMULA_RE = /<f\b([^>]*)>([\s\S]*?)<\/f>/;

function inputToCell(base: Cell | undefined, col: string, value: CellInput): Cell {
  if (value === null) {
    return { col, attrs: setCellAttr(base?.attrs ?? '', 't', null), inner: null };
  }
  if (typeof value === 'number') return numberCell(base, col, value);
  if (typeof value === 'string') return textCell(base, col, value);
  return numberCell(base, col, excelDateSerial(value.date));
}

const refRe = /^\$?([A-Z]{1,3})\$?(\d+)$/;

export async function fillSheetTemplate(
  template: ArrayBuffer | Uint8Array,
  spec: SheetFillSpec,
): Promise<SheetFillResult> {
  const zip = await loadZip(template);
  const path = await sheetPath(zip, spec.sheetIndex ?? 0);
  let xml = await zip.file(path)?.async('string');
  if (!xml) throw new Error('El template no tiene hoja de cálculo.');
  const shared = readSharedStrings((await zip.file('xl/sharedStrings.xml')?.async('string')) ?? null);

  const sdMatch = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>|<sheetData\b[^>]*\/>/.exec(xml);
  if (!sdMatch) throw new Error('El template no tiene datos.');
  const rows = parseRows(sdMatch[1] ?? '');
  const first = spec.dataRow;

  // Pie: primera fila con contenido debajo de la de datos que no es otra fila de datos
  // (dice TOTAL / SUBTOTAL, o su columna A trae texto que no es número).
  const textOf = (row: Row, col: string) => {
    const c = row.cells.find((x) => x.col === col);
    return c ? cellText(c, shared).trim() : '';
  };
  const hasContent = (row: Row) => row.cells.some((c) => cellText(c, shared).trim() !== '' || /<f\b/.test(c.inner ?? ''));
  const isFooter = (row: Row) =>
    row.cells.some((c) => /TOTAL/i.test(cellText(c, shared))) ||
    (textOf(row, 'A') !== '' && Number.isNaN(Number(textOf(row, 'A'))));
  const footerTpl =
    rows.find((row) => row.r > first && hasContent(row) && isFooter(row))?.r ?? first + 1;
  const tplLastData = footerTpl - 1;
  const n = Math.max(1, spec.lines.length);
  const lastData = first + n - 1;
  const delta = lastData - tplLastData;
  const newFooter = footerTpl + delta;

  const templateRow: Row = rows.find((x) => x.r === first) ?? { r: first, attrs: '', cells: [] };

  // ── Valores escritos (para valores en caché de fórmulas) ──
  const written = new Map<string, number | string>();
  const numAt = (ref: string): number | null => {
    const v = written.get(ref);
    return typeof v === 'number' ? v : null;
  };
  const rangeRefs = (a: string, b: string): string[] => {
    const ma = refRe.exec(a);
    const mb = refRe.exec(b);
    if (!ma?.[1] || !ma[2] || !mb?.[1] || !mb[2]) return [];
    const out: string[] = [];
    for (let c = colToNum(ma[1]); c <= colToNum(mb[1]); c++) {
      for (let r = Number(ma[2]); r <= Number(mb[2]); r++) out.push(`${numToCol(c)}${r}`);
    }
    return out;
  };
  const evaluate = (formula: string): number | string | null => {
    const f = formula.replace(/\$/g, '').trim();
    const single = refRe.exec(f);
    if (single) return written.get(f) ?? null;
    const prod = /^([A-Z]{1,3}\d+)\*([A-Z]{1,3}\d+)$/.exec(f);
    if (prod?.[1] && prod[2]) {
      const a = numAt(prod[1]);
      const b = numAt(prod[2]);
      return a !== null && b !== null ? a * b : null;
    }
    const sum = /^SUM\(([A-Z]{1,3}\d+):([A-Z]{1,3}\d+)\)$/.exec(f);
    if (sum?.[1] && sum[2]) {
      let t = 0;
      for (const r of rangeRefs(sum[1], sum[2])) {
        // como Excel: las celdas vacías no cuentan (SUM(L19:M20) con M vacía)
        if (!written.has(r)) continue;
        const v = numAt(r);
        if (v === null) return null;
        t += v;
      }
      return Math.round(t * 1e6) / 1e6;
    }
    const sp = /^SUMPRODUCT\(([A-Z]{1,3}\d+):([A-Z]{1,3}\d+),([A-Z]{1,3}\d+):([A-Z]{1,3}\d+)\)$/.exec(f);
    if (sp?.[1] && sp[2] && sp[3] && sp[4]) {
      const r1 = rangeRefs(sp[1], sp[2]);
      const r2 = rangeRefs(sp[3], sp[4]);
      if (r1.length !== r2.length) return null;
      let t = 0;
      for (let i = 0; i < r1.length; i++) {
        const a = numAt(r1[i] ?? '');
        const b = numAt(r2[i] ?? '');
        if (a === null || b === null) return null;
        t += a * b;
      }
      return Math.round(t * 1e6) / 1e6;
    }
    return null;
  };
  /** Pone la fórmula y su valor en caché (si se puede calcular) */
  const withFormula = (c: Cell, ref: string, formula: string): Cell => {
    const v = evaluate(formula);
    const fTag = `<f>${escapeXml(formula)}</f>`;
    if (typeof v === 'number') {
      written.set(ref, v);
      return { ...c, attrs: setCellAttr(c.attrs, 't', null), inner: `${fTag}<v>${v}</v>` };
    }
    if (typeof v === 'string') {
      written.set(ref, v);
      return { ...c, attrs: setCellAttr(c.attrs, 't', 'str'), inner: `${fTag}<v>${escapeXml(v)}</v>` };
    }
    return { ...c, attrs: setCellAttr(c.attrs, 't', null), inner: fTag };
  };
  const formulaOf = (c: Cell) => {
    const m = c.inner ? FORMULA_RE.exec(c.inner) : null;
    return m ? unescapeXml(m[2] ?? '') : null;
  };
  const record = (ref: string, value: CellInput) => {
    if (typeof value === 'number' || typeof value === 'string') written.set(ref, value);
    else if (value && typeof value === 'object') written.set(ref, excelDateSerial(value.date));
  };

  // ── Encabezado (arriba de los datos): valores sueltos ──
  const above: Row[] = rows.filter((row) => row.r < first).map((row) => ({ ...row, cells: [...row.cells] }));
  const below: Row[] = rows
    .filter((row) => row.r >= footerTpl)
    .map((row) => ({ ...row, r: row.r + delta, cells: [...row.cells] }));

  const placeCell = (tplRef: string, value: CellInput) => {
    const m = refRe.exec(tplRef);
    if (!m?.[1] || !m[2]) return;
    const col = m[1];
    const tplRowNum = Number(m[2]);
    if (tplRowNum >= first && tplRowNum < footerTpl) return; // área de datos: va por líneas
    const target = tplRowNum >= footerTpl ? below : above;
    const r = tplRowNum >= footerTpl ? tplRowNum + delta : tplRowNum;
    let row = target.find((x) => x.r === r);
    if (!row) {
      row = { r, attrs: '', cells: [] };
      target.push(row);
    }
    upsertCell(row, inputToCell(row.cells.find((c) => c.col === col), col, value));
    record(`${col}${r}`, value);
  };
  for (const [ref, value] of Object.entries(spec.cells ?? {})) placeCell(ref, value);

  // ── Filas de datos ──
  const dataRows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const r = first + i;
    const line = spec.lines[i] ?? {};
    const row: Row = { r, attrs: templateRow.attrs, cells: [] };
    for (const c of templateRow.cells) {
      if (c.col in line) continue;
      const f = formulaOf(c);
      if (f !== null) {
        // fórmula de la fila (=G19*K19) → apunta a la fila nueva
        const reRowed = f.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g, (all, d1, col, d2, rr) =>
          Number(rr) === first ? `${d1}${col}${d2}${r}` : all,
        );
        row.cells.push({ col: c.col, attrs: c.attrs, inner: `<f>${escapeXml(reRowed)}</f>` });
      } else if (spec.clearUnassigned) {
        row.cells.push({ col: c.col, attrs: setCellAttr(c.attrs, 't', null), inner: null });
      } else {
        row.cells.push({ ...c });
        const t = cellText(c, shared);
        if (t !== '') written.set(`${c.col}${r}`, Number.isNaN(Number(t)) ? t : Number(t));
      }
    }
    for (const [col, value] of Object.entries(line)) {
      upsertCell(row, inputToCell(templateRow.cells.find((c) => c.col === col), col, value));
      record(`${col}${r}`, value);
    }
    row.cells.sort((a, b) => colToNum(a.col) - colToNum(b.col));
    dataRows.push(row);
  }
  // valores en caché de las fórmulas de las filas de datos
  for (const row of dataRows) {
    row.cells = row.cells.map((c) => {
      const f = formulaOf(c);
      return f !== null ? withFormula(c, `${c.col}${row.r}`, f) : c;
    });
  }

  // ── Pie: recorre referencias y convierte =X20 / =A20*I20 en sumas de todas las filas ──
  const inData = (rr: string) => Number(rr) >= first && Number(rr) <= tplLastData;
  const rewriteFooter = (f: string): string => {
    // "=+A30" es lo mismo que "=A30": el + inicial no cambia nada
    const t = f.trim().replace(/^\+\s*/, '');
    const single = refRe.exec(t);
    if (single?.[1] && single[2] && inData(single[2])) {
      return `SUM(${single[1]}${first}:${single[1]}${lastData})`;
    }
    const prod = /^\$?([A-Z]{1,3})\$?(\d+)\*\$?([A-Z]{1,3})\$?(\d+)$/.exec(t);
    if (prod?.[1] && prod[2] && prod[3] && prod[4] && inData(prod[2]) && inData(prod[4])) {
      return `SUMPRODUCT(${prod[1]}${first}:${prod[1]}${lastData},${prod[3]}${first}:${prod[3]}${lastData})`;
    }
    // Rangos dentro de la fórmula: los que caen en el área de datos (SUM(G19:G19), SUM(L19:M19))
    // se estiran a todas las filas de datos; los demás se recorren. Se guardan aparte para que
    // shiftRefs no los vuelva a recorrer.
    const kept: string[] = [];
    const masked = f.replace(
      /\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)/g,
      (m: string, c1: string, r1: string, c2: string, r2: string) => {
        const out =
          inData(r1) && inData(r2)
            ? `${c1}${first}:${c2}${lastData}`
            : shiftRange(m.replace(/\$/g, ''), footerTpl, delta);
        kept.push(out);
        return `§${kept.length - 1}§`;
      },
    );
    return shiftRefs(masked, footerTpl, delta).replace(/§(\d+)§/g, (_m, i: string) => kept[Number(i)] ?? '');
  };
  for (const row of below) {
    row.cells = row.cells.map((c) => {
      const f = formulaOf(c);
      return f !== null ? withFormula(c, `${c.col}${row.r}`, rewriteFooter(f)) : c;
    });
  }
  // fórmulas del encabezado (C6 =N5) y otras que apunten a lo escrito / recorrido
  for (const row of above) {
    row.cells = row.cells.map((c) => {
      const f = formulaOf(c);
      return f !== null ? withFormula(c, `${c.col}${row.r}`, shiftRefs(f, footerTpl, delta)) : c;
    });
  }

  const allRows = [...above, ...dataRows, ...below].sort((a, b) => a.r - b.r);
  for (const row of allRows) row.cells.sort((a, b) => colToNum(a.col) - colToNum(b.col));
  const newSheetData = `<sheetData>${allRows.map(serializeRow).join('')}</sheetData>`;
  xml = xml.slice(0, sdMatch.index) + newSheetData + xml.slice(sdMatch.index + sdMatch[0].length);

  // ── Celdas combinadas ──
  const mergeBlock = /<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/.exec(xml);
  const merges = mergeBlock
    ? Array.from((mergeBlock[1] ?? '').matchAll(/<mergeCell\b[^>]*ref="([^"]+)"[^>]*\/>/g)).map((m) => m[1] ?? '')
    : [];
  const rowOf = (ref: string) => Number(/\d+/.exec(ref)?.[0] ?? 0);
  const ends = (m: string): [string, string] => {
    const [a = '', b] = m.split(':');
    return [a, b ?? a];
  };
  const colsOf = (m: string) => ends(m).map((p) => p.replace(/\d+/g, '')) as [string, string];
  const rowMerges: ReadonlyArray<readonly [string, string]> =
    spec.dataMerges ??
    merges
      .filter((m) => {
        const [a, b] = ends(m);
        return rowOf(a) === first && rowOf(b) === first;
      })
      .map(colsOf);
  const newMerges: string[] = [];
  for (const m of merges) {
    const [a, b] = ends(m);
    if (rowOf(a) < footerTpl && rowOf(b) >= first) continue; // tocan el área de datos
    newMerges.push(shiftRange(m, footerTpl, delta));
  }
  for (let r = first; r <= lastData; r++) {
    for (const [ca, cb] of rowMerges) newMerges.push(`${ca}${r}:${cb}${r}`);
  }
  if (mergeBlock || newMerges.length) {
    const block = `<mergeCells count="${newMerges.length}">${newMerges
      .map((m) => `<mergeCell ref="${m}"/>`)
      .join('')}</mergeCells>`;
    xml = mergeBlock
      ? xml.replace(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/, block)
      : xml.replace('</sheetData>', `</sheetData>${block}`);
  }

  if (delta) {
    xml = xml.replace(/<dimension\b([^>]*?)ref="([^"]+)"/, (_a, pre: string, ref: string) =>
      `<dimension${pre}ref="${shiftRange(ref, footerTpl, delta)}"`,
    );
    xml = xml.replace(/<brk\b([^>]*?)id="(\d+)"/g, (all, pre: string, id: string) =>
      Number(id) >= footerTpl - 1 ? `<brk${pre}id="${Number(id) + delta}"` : all,
    );
    xml = xml.replace(/\ssqref="([^"]+)"/g, (_a, refs: string) =>
      ` sqref="${refs
        .split(' ')
        .map((r) => shiftRange(r, footerTpl, delta))
        .join(' ')}"`,
    );

    // dibujos anclados debajo de los datos (línea de firma): filas 0-based
    const rels = await zip.file(relsPathFor(path))?.async('string');
    if (rels) {
      for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        const tag = m[0];
        if (!/\/drawing"/.test(tag)) continue;
        const target = getAttr(` ${tag.slice(13)}`, 'Target');
        if (!target) continue;
        const dPath = resolveRelTarget(path, target);
        const dXml = await zip.file(dPath)?.async('string');
        if (!dXml) continue;
        const zeroBasedFrom = footerTpl - 1;
        zip.file(
          dPath,
          dXml.replace(/<xdr:row>(\d+)<\/xdr:row>/g, (all, v: string) =>
            Number(v) >= zeroBasedFrom ? `<xdr:row>${Number(v) + delta}</xdr:row>` : all,
          ),
        );
      }
    }

    const wbXml = await zip.file('xl/workbook.xml')?.async('string');
    if (wbXml) {
      zip.file(
        'xl/workbook.xml',
        wbXml.replace(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g, (_a, attrs: string, body: string) =>
          `<definedName${attrs}>${shiftRefs(body, footerTpl, delta)}</definedName>`,
        ),
      );
    }
  }

  zip.file(path, xml);

  // Que Excel recalcule al abrir y quitar calcChain (referencias viejas)
  let wbXml = (await zip.file('xl/workbook.xml')?.async('string')) ?? '';
  wbXml = /<calcPr\b/.test(wbXml)
    ? wbXml.replace(/<calcPr\b([^>]*?)\/>/, (_a, attrs: string) =>
        `<calcPr${stripAttr(attrs, 'fullCalcOnLoad')} fullCalcOnLoad="1"/>`,
      )
    : wbXml.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
  zip.file('xl/workbook.xml', wbXml);
  if (zip.file('xl/calcChain.xml')) {
    zip.remove('xl/calcChain.xml');
    const ct = (await zip.file('[Content_Types].xml')?.async('string')) ?? '';
    zip.file('[Content_Types].xml', ct.replace(/<Override\b[^>]*calcChain[^>]*\/>/, ''));
    const wr = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) ?? '';
    zip.file('xl/_rels/workbook.xml.rels', wr.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ''));
  }

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { bytes, firstDataRow: first, lastDataRow: lastData, footerRow: newFooter };
}

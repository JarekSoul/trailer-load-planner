/**
 * CsvTemplateFiller
 * Llena templates CSV con etiquetas {…} (etiquetas GM "MGOCSVFLAT").
 *
 * - Las etiquetas de documento ({NO. ENVIO}, {FECHA … HORAESTIMADA}) se reemplazan donde estén.
 * - La fila que trae etiquetas de línea (fila 18 en el template GM) se repite una vez por parte.
 * - Con la hoja "Etiquetas" cargada, cada columna cuyo encabezado (fila de arriba) coincide con
 *   una columna de esa hoja (PO Number, Package STD, Gross Weight, Label_Print_Line_7, G/M/I…)
 *   toma el valor de la hoja para esa parte y destino.
 * - Se respeta el fin de línea del template (CRLF) y el salto final.
 */

import type { PackingListDoc } from './PackingListGenerator';
import { makeTagValues, resolveTag, type TagFillOptions, type TaggedFillResult } from './TaggedTemplateFiller';
import type { CellInput } from './XlsxTemplateEngine';
import { normalizeLabelHeader } from '../edi/GmLabelSpecs';

const TAG_RE = /\{([^{}]+)\}/g;

/** Parser RFC 4180 sencillo: comas, comillas dobles y saltos dentro de comillas. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const quote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function serializeCsv(rows: string[][], eol = '\r\n', trailingEol = true): string {
  return rows.map((r) => r.map(quote).join(',')).join(eol) + (trailingEol ? eol : '');
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const fmt = (v: CellInput): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return `${pad2(v.date.getDate())}/${pad2(v.date.getMonth() + 1)}/${String(v.date.getFullYear()).slice(2)}`;
  if (typeof v === 'number') return String(Math.round(v * 100) / 100);
  return v;
};

function decode(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return new TextDecoder('utf-8').decode(u8).replace(/^\uFEFF/, '');
}

export function csvTemplateHasTags(template: ArrayBuffer | Uint8Array): boolean {
  return Array.from(decode(template).matchAll(TAG_RE)).some((m) => resolveTag(m[1] ?? ''));
}

export function fillCsvTemplate(
  template: ArrayBuffer | Uint8Array,
  doc: PackingListDoc,
  generatedAt: Date = new Date(),
  opts: TagFillOptions = {},
): TaggedFillResult {
  const text = decode(template);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const trailing = /\r?\n$/.test(text);
  const rows = parseCsv(text);
  const unknown = new Set<string>();
  const { docValue, lineValue, specFor, palletsOf, stdOf, grossPerPalletOf, grossPerPackageOf, noteMissing, missingList } = makeTagValues(doc, generatedAt, opts);

  const tagsIn = (s: string) =>
    Array.from(s.matchAll(TAG_RE)).map((m) => ({ raw: m[0], inner: m[1] ?? '', field: resolveTag(m[1] ?? '') }));
  const dataIdx = rows.findIndex((r) => r.some((c) => tagsIn(c).some((t) => t.field?.kind === 'line')));
  const dataHeader = (rows[dataIdx - 1] ?? []).map(normalizeLabelHeader);
  // Etiqueta de columna: en el renglón de datos, {Label_Print_Line_1} bajo el encabezado
  // "Label_Print_Line_1" toma el valor de esa columna en la hoja Etiquetas (por parte).
  const columnTagOf = (cell: string, ci: number): string | null => {
    const m = /^\s*\{([^{}]+)\}\s*$/.exec(cell);
    const inner = m?.[1] ?? '';
    const h = dataHeader[ci] ?? '';
    return m && h && !resolveTag(inner) && normalizeLabelHeader(inner) === h ? inner.trim() : null;
  };
  rows.forEach((r, ri) =>
    r.forEach((c, ci) => {
      if (ri === dataIdx && columnTagOf(c, ci)) return;
      for (const t of tagsIn(c)) if (!t.field) unknown.add(t.raw);
    }),
  );

  const fill = (cell: string, line?: { l: PackingListDoc['lines'][number]; i: number }) => {
    let out = cell;
    for (const t of tagsIn(cell)) {
      if (!t.field) continue;
      const v =
        t.field.kind === 'doc'
          ? docValue(t.field.field)
          : line
            ? lineValue(t.field.field, line.l, line.i)
            : null;
      out = out.replace(t.raw, fmt(v));
    }
    return out;
  };

  const out: string[][] = [];
  rows.forEach((r, ri) => {
    if (ri !== dataIdx) {
      out.push(r.map((c) => fill(c)));
      return;
    }
    const header = dataHeader;
    // Con separación de pallets (envío exacto / excepción de empaque) la parte sale en una fila por tipo de pallet.
    const printed: Array<{ l: PackingListDoc['lines'][number]; split: { pallets: number; piecesPerPallet: number } | null }> = [];
    for (const l of doc.lines) {
      if (l.packaging && l.packaging.length > 0) for (const split of l.packaging) printed.push({ l, split });
      else printed.push({ l, split: null });
    }
    printed.forEach(({ l, split }, i) => {
      const spec = specFor(l);
      const specByHeader = new Map<string, string | number>();
      if (spec) for (const [h, v] of Object.entries(spec.values)) specByHeader.set(normalizeLabelHeader(h), v);
      out.push(
        r.map((c, ci) => {
          const h = header[ci] ?? '';
          // STD, tarimas y peso por tarima se calculan (reglas de embarque + hoja)
          const computed = (label: string, v: number | null) => {
            if (v === null || !Number.isFinite(v)) noteMissing(label, l);
            return fmt(v);
          };
          if (h === 'PACKAGE STD') return computed('Package STD', split ? split.piecesPerPallet : stdOf(l));
          if (h === 'NUMBER OF PACKAGE') return computed('tarimas', split ? split.pallets : palletsOf(l));
          if (h === 'GROSS WEIGHT') return computed('peso bruto por tarima', split ? grossPerPackageOf(l, split) : grossPerPalletOf(l));
          // La parte siempre es la del plan; lo demás puede venir de la hoja Etiquetas
          if (h && h !== 'PART NUMBER' && specByHeader.has(h)) return fmt(specByHeader.get(h) ?? null);
          const colTag = columnTagOf(c, ci);
          if (colTag) {
            noteMissing(colTag, l);
            return '';
          }
          return fill(c, { l, i });
        }),
      );
    });
  });

  const csv = serializeCsv(out, eol, trailing);
  return { bytes: new TextEncoder().encode(csv), unknownTags: Array.from(unknown), missing: missingList() };
}

/**
 * TaggedTemplateFiller
 * Llena cualquier template (CI, PL, BOL, Etiquetas) que traiga etiquetas entre llaves
 * escritas en sus celdas, por ejemplo {no. de envio}, {Fecha}, {no. de parte}.
 *
 *  - La fila que trae etiquetas de línea (parte, piezas, pesos, precio…) se repite una
 *    vez por número de parte del trailer, con su formato, celdas combinadas y fórmulas.
 *  - Las etiquetas fuera de esa fila son del documento (envío, fecha, totales, total en letra).
 *    Una etiqueta de línea fuera de la fila de datos da el TOTAL (ej. {cantidad de pzas} → total de piezas).
 *  - Si la celda es solo la etiqueta, se escribe con su tipo (número / fecha) y se conserva
 *    el formato de la celda; si la etiqueta va dentro de un texto, se reemplaza en el texto.
 *  - Lo que no tiene etiqueta no se toca.
 *
 * Las etiquetas se reconocen por palabras clave (sin importar mayúsculas, acentos ni
 * puntos), así que {no. de envio}, {Envío} o {ENVIO} son la misma.
 */

import type { PackingListDoc } from '@domain/shipping/PackingList';
import { fillSheetTemplate, readTemplateCells } from './XlsxTemplateEngine';
import {
  resolveTag,
  makeTagValues,
  expandPackagingLines,
  LINE_TOTAL,
  type CellInput,
  type TagField,
  type TagFillOptions,
} from '@domain/shipping/DocTags';

export * from '@domain/shipping/DocTags';

// ─── Llenado ──────────────────────────────────────────────────────────────────

const TAG_RE = /\{([^{}]+)\}/g;

export interface TaggedFillResult {
  bytes: Uint8Array;
  /** Etiquetas que no se reconocieron (se dejaron tal cual) */
  unknownTags: string[];
  /** Datos que el template pide pero quedaron vacíos ("PO Number de 86774811") */
  missing: string[];
}

/** ¿El template trae etiquetas {…}? */
export async function templateHasTags(template: ArrayBuffer | Uint8Array): Promise<boolean> {
  const cells = await readTemplateCells(template);
  return cells.some((c) => !c.formula && Array.from(c.text.matchAll(TAG_RE)).some((m) => resolveTag(m[1] ?? '')));
}

export async function fillTaggedTemplate(
  template: ArrayBuffer | Uint8Array,
  rawDoc: PackingListDoc,
  generatedAt: Date = new Date(),
  opts: TagFillOptions = {},
): Promise<TaggedFillResult> {
  const doc = expandPackagingLines(rawDoc, opts); // una fila por tipo de tarima (envío exacto)
  const cells = await readTemplateCells(template);
  const unknown = new Set<string>();

  const tagged = cells
    .filter((c) => !c.formula) // el valor en caché de una fórmula (=G19) no es etiqueta
    .map((c) => ({
      ...c,
      tags: Array.from(c.text.matchAll(TAG_RE)).map((m) => ({ raw: m[0], field: resolveTag(m[1] ?? '') })),
    }))
    .filter((c) => c.tags.length > 0);
  for (const c of tagged) for (const t of c.tags) if (!t.field) unknown.add(t.raw);

  // Fila de datos: la que trae más etiquetas de línea (en el BOL la fila 24 trae {no de pallets
  // enviados} como total y la 30 es el renglón por parte); empate → la primera
  const lineTagCount = new Map<number, number>();
  for (const c of tagged) {
    const n = c.tags.filter((t) => t.field?.kind === 'line').length;
    if (n) lineTagCount.set(c.row, (lineTagCount.get(c.row) ?? 0) + n);
  }
  let dataRow: number | undefined;
  for (const [r, n] of [...lineTagCount.entries()].sort((a, b) => a[0] - b[0])) {
    if (dataRow === undefined || n > (lineTagCount.get(dataRow) ?? 0)) dataRow = r;
  }
  const { docValue, lineValue, missingList } = makeTagValues(doc, generatedAt, opts);

  /** Valor de una celda: si es solo la etiqueta, valor con tipo; si no, texto reemplazado */
  const resolveCell = (
    text: string,
    tags: Array<{ raw: string; field: TagField | undefined }>,
    valueOf: (t: TagField) => CellInput,
  ): CellInput | undefined => {
    if (tags.every((t) => !t.field)) return undefined; // solo etiquetas desconocidas: no se toca
    const only = tags.length === 1 && text.trim() === tags[0]?.raw;
    if (only && tags[0]?.field) return valueOf(tags[0].field);
    let out = text;
    for (const t of tags) {
      if (!t.field) continue;
      const v = valueOf(t.field);
      const s =
        v === null
          ? ''
          : typeof v === 'object'
            ? `${String(v.date.getDate()).padStart(2, '0')}/${String(v.date.getMonth() + 1).padStart(2, '0')}/${String(v.date.getFullYear()).slice(2)}`
            : String(v);
      out = out.replace(t.raw, s);
    }
    return out;
  };

  const docCells: Record<string, CellInput> = {};
  // Total con letra sin etiqueta ("SAY US DOLLARS … ONLY" escrito fijo en el template): se recalcula
  for (const c of cells) {
    if (c.formula || c.row === dataRow || /\{[^{}]+\}/.test(c.text)) continue;
    if (/^\s*SAY\s+US\s+DOLLARS\b/i.test(c.text)) docCells[c.ref] = docValue('amountWords');
  }
  const lineCells = tagged.filter((c) => c.row === dataRow);
  for (const c of tagged) {
    if (c.row === dataRow) continue;
    const v = resolveCell(c.text, c.tags, (t) =>
      t.kind === 'doc' ? docValue(t.field) : LINE_TOTAL[t.field] ? docValue(LINE_TOTAL[t.field]!) : null,
    );
    if (v !== undefined) docCells[c.ref] = v;
  }

  if (dataRow === undefined) {
    // Sin renglón de partes: solo encabezado; se usa la fila siguiente al encabezado como "datos" vacía
    const res = await fillSheetTemplate(template, {
      dataRow: Math.max(...cells.map((c) => c.row), 1) + 1,
      lines: [{}],
      cells: docCells,
    });
    return { bytes: res.bytes, unknownTags: Array.from(unknown), missing: missingList() };
  }

  const lines = doc.lines.map((l, i) => {
    const rec: Record<string, CellInput> = {};
    for (const c of lineCells) {
      const v = resolveCell(c.text, c.tags, (t) =>
        t.kind === 'line' ? lineValue(t.field, l, i) : docValue(t.field),
      );
      if (v !== undefined) rec[c.col] = v;
    }
    return rec;
  });

  const res = await fillSheetTemplate(template, { dataRow, lines, cells: docCells });
  return { bytes: res.bytes, unknownTags: Array.from(unknown), missing: missingList() };
}

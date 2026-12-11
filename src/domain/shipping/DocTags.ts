/**
 * DocTags (dominio)
 * Vocabulario de etiquetas {…} de los templates y el cálculo de sus valores a partir de un
 * PackingListDoc. Lógica pura; leer/escribir el .xlsx vive en infraestructura.
 */

import type { PackingListDoc, PackingListLine } from './PackingList';
import { plDescription, shownPiecesPerPallet } from './PackingList';
import { splitsPieces } from './PackagingException';
import { invoiceDigits } from './DocFileNames';
import { findGmLabelSpec, type GmLabelSpec } from './GmLabelSpec';
import { rulePiecesPerPallet } from './GmShippingRules';

/** Valor de una celda a escribir (mismo tipo que usa el motor de templates) */
export type CellInput = number | string | { date: Date } | null;

// ─── Campos ───────────────────────────────────────────────────────────────────

export type LineField =
  | 'lineNo'
  | 'partCode'
  | 'easCode'
  | 'lizhongCode'
  | 'description'
  | 'pieces'
  | 'pallets'
  | 'piecesPerPallet'
  | 'netKg'
  | 'grossKg'
  | 'unitPrice'
  | 'amount'
  | 'poNumber'
  | 'packageStd';

export type DocField =
  | 'invoiceNo'
  | 'invoiceDigits'
  | 'date'
  | 'shipmentDateTime'
  | 'destination'
  | 'amountWords'
  | 'totalPieces'
  | 'totalPallets'
  | 'totalNetKg'
  | 'totalGrossKg'
  | 'totalAmount'
  | 'lineCount'
  | 'trailerNo'
  | 'plateNo'
  | 'sealNo';

export type TagField = { kind: 'line'; field: LineField } | { kind: 'doc'; field: DocField };

/** Nombre legible de cada dato, para la alarma de datos faltantes */
export const FIELD_LABEL: Record<LineField | DocField, string> = {
  lineNo: 'consecutivo',
  partCode: 'No. de parte',
  easCode: 'código EAS',
  lizhongCode: 'código Lizhong',
  description: 'descripción',
  pieces: 'piezas',
  pallets: 'tarimas',
  piecesPerPallet: 'piezas por tarima',
  netKg: 'peso neto',
  grossKg: 'peso bruto',
  unitPrice: 'precio',
  amount: 'importe (falta precio)',
  poNumber: 'PO Number',
  packageStd: 'Package STD',
  invoiceNo: 'No. de envío',
  invoiceDigits: 'No. de envío',
  date: 'fecha',
  shipmentDateTime: 'fecha/hora de embarque',
  destination: 'destino',
  amountWords: 'total con letra (falta precio)',
  totalPieces: 'total de piezas',
  totalPallets: 'total de tarimas (falta en alguna parte)',
  totalNetKg: 'total peso neto (falta en alguna parte)',
  totalGrossKg: 'total peso bruto (falta en alguna parte)',
  totalAmount: 'total del monto (falta precio en alguna parte)',
  lineCount: 'número de partes',
  trailerNo: 'No. de caja',
  plateNo: 'placas',
  sealNo: 'No. de sello',
};

export const isEmptyValue = (v: CellInput | undefined) =>
  v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (typeof v === 'number' && !Number.isFinite(v));

export const LINE_TOTAL: Partial<Record<LineField, DocField>> = {
  pieces: 'totalPieces',
  pallets: 'totalPallets',
  netKg: 'totalNetKg',
  grossKg: 'totalGrossKg',
  amount: 'totalAmount',
};

/** Etiquetas sugeridas (todas sus variantes con las mismas palabras también funcionan) */
export const TAG_GUIDE: Array<{ tag: string; meaning: string }> = [
  { tag: '{no. de envio}', meaning: 'No. de envío (GMS261123)' },
  { tag: '{envio sin prefijo}', meaning: 'Solo los números del envío (261123)' },
  { tag: '{Fecha}', meaning: 'Fecha en que se genera (respeta el formato de la celda)' },
  { tag: '{FECHA FORMATO AAAAMMDD - HORAESTIMADA}', meaning: 'Fecha del plan + hora estimada: 20261127-1100' },
  { tag: '{PO NUMBER}', meaning: 'PO de la parte (hoja Etiquetas)' },
  { tag: '{PACKAGE STD}', meaning: 'Piezas por empaque (hoja Etiquetas)' },
  { tag: '{destino}', meaning: 'Destino GM' },
  { tag: '{consecutivo}', meaning: 'No. de renglón: 1, 2, 3…' },
  { tag: '{no. de parte}', meaning: 'No. de parte GM' },
  { tag: '{codigo EAS}', meaning: 'Código EAS' },
  { tag: '{lizhong}', meaning: 'No. Lizhong' },
  { tag: '{descripcion}', meaning: '"parte (lizhong)"' },
  { tag: '{cantidad de pzas}', meaning: 'Piezas (fuera del renglón: total de piezas)' },
  { tag: '{tarimas}', meaning: 'Tarimas (fuera del renglón: total)' },
  { tag: '{pzas por tarima}', meaning: 'Piezas por tarima' },
  { tag: '{peso neto}', meaning: 'KG neto del renglón (fuera: total)' },
  { tag: '{peso bruto}', meaning: 'KG bruto del renglón (fuera: total)' },
  { tag: '{precio unitario}', meaning: 'Precio unitario (lista de códigos col. D)' },
  { tag: '{importe}', meaning: 'Precio × piezas (fuera del renglón: total). También {precio total por no de parte}' },
  { tag: '{total con letra}', meaning: 'SAY US DOLLARS … ONLY' },
  { tag: '{no de caja}', meaning: 'No. de caja (se captura por trailer en la tarjeta del BOL)' },
  { tag: '{no de placa}', meaning: 'Placas (se captura por trailer)' },
  { tag: '{no de sello}', meaning: 'No. de sello (se captura por trailer)' },
  { tag: '{no de parte + lizhong}', meaning: '"85703656 (10098-2290)"' },
];

const PALLET_WORDS = ['tarima', 'tarimas', 'pallet', 'pallets', 'palletes', 'paletas', 'palets'];

function normTag(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();
}

/** Reconoce una etiqueta por palabras clave. undefined = etiqueta desconocida. */
export function resolveTag(raw: string): TagField | undefined {
  const t = normTag(raw);
  const has = (...w: string[]) => w.some((x) => new RegExp(`(^| )${x}( |$)`).test(t));
  const line = (field: LineField): TagField => ({ kind: 'line', field });
  const doc = (field: DocField): TagField => ({ kind: 'doc', field });

  if (has('letra', 'letras', 'words', 'palabras')) return doc('amountWords');
  // Datos que se capturan a mano por trailer (BOL)
  if (has('sello', 'seal')) return doc('sealNo');
  if (has('placa', 'placas', 'plates', 'plate')) return doc('plateNo');
  if (has('caja', 'remolque', 'trailer')) return doc('trailerNo');
  if (has('envio', 'invoice', 'factura', 'embarque')) {
    return has('prefijo', 'numeros', 'digitos') ? doc('invoiceDigits') : doc('invoiceNo');
  }
  if (has('fecha', 'date')) {
    // {FECHA FORMATO AAAMMDD - HORAESTIMADA} → 20261127-1100
    return /aaa+mmdd|yyyymmdd|hora/.test(t) ? doc('shipmentDateTime') : doc('date');
  }
  if (has('consecutivo', 'renglon', 'linea', 'no', '#') && t.split(' ').length <= 2 && !has('parte')) {
    return line('lineNo');
  }
  if (has('consecutivo', 'renglon')) return line('lineNo');
  if (has('eas')) return line('easCode');
  if (has('po') || /orden de compra|purchase order/.test(t)) return line('poNumber');
  if (has('std', 'estandar', 'standard')) return line('packageStd');
  // {no de parte + no de parte de lizhong con formato noparte (noparte-lizhong)} → "85703656 (10098-2290)"
  if (has('lizhong', 'lz') && has('parte', 'part') && /\+|formato|\(/.test(raw)) return line('description');
  if (has('lizhong', 'lz')) return line('lizhongCode');
  if (has('descripcion', 'description')) return line('description');
  if (has('pzas', 'piezas', 'pcs', 'pz') && has(...PALLET_WORDS)) {
    // {total de piezas no pallets x no de piezas por pallet …} = total de piezas
    if (has('total')) return doc('totalPieces');
    return line('piecesPerPallet');
  }
  if (has('neto', 'net')) return has('total') ? doc('totalNetKg') : line('netKg');
  if (has('bruto', 'gross')) return has('total') ? doc('totalGrossKg') : line('grossKg');
  if (has('precio', 'precios', 'price', 'unitario', 'valor')) {
    // {precio total por no de parte} = importe; fuera del renglón ({suma … precios totales}) = total
    return has('total', 'totales', 'suma', 'amount') && !has('unitario') ? line('amount') : line('unitPrice');
  }
  if (has('importe', 'amount', 'monto')) return has('total') ? doc('totalAmount') : line('amount');
  if (has(...PALLET_WORDS)) return has('total') ? doc('totalPallets') : line('pallets');
  if (has('cantidad', 'pzas', 'piezas', 'pcs', 'qty')) return has('total') ? doc('totalPieces') : line('pieces');
  if (has('parte', 'part')) return line('partCode');
  if (has('destino', 'destination')) return doc('destination');
  return undefined;
}

// ─── Total con letra (inglés) ─────────────────────────────────────────────────

const ONES = [
  'ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN',
  'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN',
];
const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];

function below100(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const t = TENS[Math.floor(n / 10)] ?? '';
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (!h) return below100(r);
  return r ? `${ONES[h]} HUNDRED AND ${below100(r)}` : `${ONES[h]} HUNDRED`;
}

/** 121415 → "ONE HUNDRED AND TWENTY-ONE THOUSAND FOUR HUNDRED AND FIFTEEN" */
export function numberToEnglish(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'ZERO';
  const scales = ['', 'THOUSAND', 'MILLION', 'BILLION'];
  const parts: string[] = [];
  let i = 0;
  while (n > 0 && i < scales.length) {
    const chunk = n % 1000;
    if (chunk) {
      const words = below1000(chunk);
      // "... THOUSAND AND FIFTEEN" cuando el último grupo es menor a 100
      const glue = i === 0 && chunk < 100 && Math.floor(n / 1000) > 0 ? 'AND ' : '';
      parts.unshift(`${glue}${words}${scales[i] ? ` ${scales[i]}` : ''}`);
    }
    n = Math.floor(n / 1000);
    i++;
  }
  return parts.join(' ');
}

/** 121415.3752 → "SAY US DOLLARS ONE HUNDRED AND TWENTY-ONE THOUSAND … AND THIRTY-EIGHT CENTS ONLY" */
export function amountToWordsUSD(amount: number): string {
  const cents = Math.round(Math.abs(amount) * 100);
  const dollars = Math.floor(cents / 100);
  const c = cents % 100;
  const base = `SAY US DOLLARS ${numberToEnglish(dollars)}`;
  return c ? `${base} AND ${below100(c)} CENTS ONLY` : `${base} ONLY`;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Códigos solo con dígitos (26456296) se escriben como número, igual que en los documentos reales */
export function asCode(code: string): CellInput {
  const t = code.trim();
  return /^[1-9]\d{0,14}$/.test(t) ? Number(t) : t;
}

export function sumOrNull(lines: PackingListLine[], pick: (l: PackingListLine) => number | null): number | null {
  let t = 0;
  for (const l of lines) {
    const v = pick(l);
    if (v === null) return null;
    t += v;
  }
  return round2(t);
}

export interface TagFillOptions {
  /** Fecha del embarque (plan); por defecto la de generación */
  shipDate?: Date;
  /** Hora estimada "HHMM" o "HH:MM" para {FECHA … HORAESTIMADA} */
  shipTime?: string;
  /** Datos de la hoja Etiquetas (PO, Package STD, peso por tarima…) */
  labelSpecs?: GmLabelSpec[];
  /** Datos capturados a mano para este trailer (caja, placas, sello) */
  trailerInfo?: { trailerNo?: string; plateNo?: string; sealNo?: string };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 20261127-1100 */
export function shipmentStamp(date: Date, time?: string): string {
  const ymd = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
  const hhmm = (time ?? '').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
  return time ? `${ymd}-${hhmm}` : ymd;
}

/** Resolución de valores de etiquetas para un documento (compartida por XLSX y CSV). */
export function makeTagValues(doc: PackingListDoc, generatedAt: Date, opts: TagFillOptions = {}) {
  const specFor = (l: PackingListLine) => {
    if (!opts.labelSpecs?.length) return undefined;
    const dest = l.gmDestination ?? doc.destinations[0] ?? '';
    return findGmLabelSpec(opts.labelSpecs, l.partCode, dest);
  };
  const destOf = (l: PackingListLine) => l.gmDestination ?? doc.destinations[0] ?? '';
  /**
   * Package STD: mandan las reglas de embarque del destino (SLP 25, Ramos 24, Springhill 18…);
   * donde la regla no lo define (Burton, Fort Wayne, Orion) se usa el de la hoja Etiquetas.
   */
  const stdOf = (l: PackingListLine): number | null =>
    // Excepción de empaque con un solo renglón: ese es el Package STD del camión
    (l.packaging?.length === 1 && splitsPieces(l.packaging) === l.pieces ? l.packaging[0]!.piecesPerPallet : null) ??
    rulePiecesPerPallet(l.partCode, destOf(l)) ??
    specFor(l)?.packageStd ??
    (l.piecesPerPallet !== null ? round2(l.piecesPerPallet) : null);
  const palletsOf = (l: PackingListLine): number | null => {
    // Excepción de empaque: las tarimas reales mandan sobre el estándar
    if (l.packaging?.length) return l.pallets;
    const std = opts.labelSpecs?.length ? stdOf(l) : null;
    return std ? Math.ceil(l.pieces / std) : l.pallets;
  };
  /**
   * Peso bruto por tarima: el de la hoja si su Package STD es el mismo que se usa;
   * si no (la regla cambió el STD), bruto del plan ÷ tarimas.
   */
  const grossPerPalletOf = (l: PackingListLine): number | null => {
    const spec = specFor(l);
    if (spec?.grossKgPerPallet !== undefined && (spec.packageStd === undefined || spec.packageStd === stdOf(l)))
      return spec.grossKgPerPallet;
    const p = palletsOf(l);
    if (l.grossKg !== null && p) return Math.round(l.grossKg / p);
    return spec?.grossKgPerPallet ?? null;
  };
  /**
   * Peso bruto de UNA tarima de un tipo (envío exacto / excepción): la completa pesa lo de la hoja o la lista;
   * una parcial = neto proporcional a sus piezas + la tara de la tarima.
   */
  const grossPerPackageOf = (l: PackingListLine, s: { piecesPerPallet: number }): number | null => {
    const std = l.stdPiecesPerPallet;
    const net = l.netKgPerPallet;
    const gross = l.grossKgPerPallet;
    if (std && net !== null && net !== undefined && gross !== null && gross !== undefined) {
      if (s.piecesPerPallet === std) return specFor(l)?.grossKgPerPallet ?? gross;
      // Pallet parcial: bruto proporcional a sus piezas. Excepción de empaque con más piezas que el estándar: neto + tara.
      if (s.piecesPerPallet < std) return round2((gross / std) * s.piecesPerPallet);
      return round2((net / std) * s.piecesPerPallet + (gross - net));
    }
    return grossPerPalletOf(l);
  };
  const totals: Record<'totalPieces' | 'totalPallets' | 'totalNetKg' | 'totalGrossKg' | 'totalAmount', number | null> = {
    totalPieces: doc.lines.reduce((s, l) => s + l.pieces, 0),
    totalPallets: sumOrNull(doc.lines, palletsOf),
    totalNetKg: sumOrNull(doc.lines, (l) => l.netKg),
    totalGrossKg: sumOrNull(doc.lines, (l) => l.grossKg),
    totalAmount: sumOrNull(doc.lines, (l) => l.amount),
  };

  const docValue = (f: DocField): CellInput => {
    switch (f) {
      case 'invoiceNo':
        return doc.invoiceNo;
      case 'invoiceDigits':
        return invoiceDigits(doc.invoiceNo);
      case 'date':
        // Fecha del documento = fecha del embarque (plan); sin plan, la de generación
        return { date: opts.shipDate ?? generatedAt };
      case 'shipmentDateTime':
        return shipmentStamp(opts.shipDate ?? generatedAt, opts.shipTime);
      case 'destination':
        return doc.destinations.join(' / ');
      case 'amountWords':
        return totals.totalAmount !== null ? amountToWordsUSD(totals.totalAmount) : null;
      case 'lineCount':
        // número de partes (no de renglones): una parte separada en tarimas completas y parcial cuenta una vez
        return new Set(doc.lines.map((l) => l.partCode.trim().toUpperCase())).size;
      case 'trailerNo':
      case 'plateNo':
      case 'sealNo':
        return opts.trailerInfo?.[f]?.trim() || null;
      default:
        return totals[f];
    }
  };

  const lineValue = (f: LineField, l: PackingListLine, i: number): CellInput => {
    switch (f) {
      case 'lineNo':
        return i + 1;
      case 'partCode':
        return asCode(l.partCode);
      case 'easCode':
        return l.easCode ? asCode(l.easCode) : null;
      case 'lizhongCode':
        return l.lizhongCode || null;
      case 'description':
        return plDescription(l);
      case 'piecesPerPallet':
        return shownPiecesPerPallet(l);
      case 'poNumber':
        return specFor(l)?.poNumber ?? null;
      case 'packageStd':
        return stdOf(l);
      case 'pallets':
        return palletsOf(l);
      default:
        return l[f];
    }
  };

  // Versiones que anotan lo que quedó vacío (para la alarma al final)
  const missing = new Set<string>();
  const noteMissing = (label: string, l?: PackingListLine) =>
    missing.add(l ? `${label} de ${l.partCode || '(sin parte)'}` : label);
  const trackedDoc = (f: DocField): CellInput => {
    const v = docValue(f);
    if (isEmptyValue(v)) noteMissing(FIELD_LABEL[f]);
    return v;
  };
  const trackedLine = (f: LineField, l: PackingListLine, i: number): CellInput => {
    const v = lineValue(f, l, i);
    if (isEmptyValue(v)) noteMissing(FIELD_LABEL[f], l);
    return v;
  };

  return {
    docValue: trackedDoc,
    lineValue: trackedLine,
    specFor,
    palletsOf,
    stdOf,
    grossPerPalletOf,
    grossPerPackageOf,
    noteMissing,
    missingList: () => Array.from(missing),
  };
}

/**
 * Separa en renglones las partes que van en tarimas de distinto tamaño (envío exacto o excepción de
 * empaque con varios renglones): 143 pzs → "7 tarimas de 20" y "1 tarima de 3", cada una con sus
 * piezas, pesos e importe. Así PL, CI y BOL salen igual que las etiquetas. Lo demás queda igual.
 */
export function expandPackagingLines(doc: PackingListDoc, opts: TagFillOptions = {}): PackingListDoc {
  if (!doc.lines.some((l) => (l.packaging?.length ?? 0) > 1)) return doc;
  const { grossPerPackageOf } = makeTagValues(doc, new Date(), opts);
  const lines: PackingListLine[] = [];
  for (const l of doc.lines) {
    if (!l.packaging || l.packaging.length < 2) {
      lines.push(l);
      continue;
    }
    for (const s of l.packaging) {
      const pieces = round2(s.pallets * s.piecesPerPallet);
      const std = l.stdPiecesPerPallet;
      const gross = grossPerPackageOf(l, s);
      lines.push({
        ...l,
        pieces,
        pallets: s.pallets,
        piecesPerPallet: s.piecesPerPallet,
        netKg:
          l.netKgPerPallet != null && std
            ? round2((l.netKgPerPallet * pieces) / std)
            : l.netKg !== null && l.pieces > 0
              ? round2((l.netKg * pieces) / l.pieces)
              : null,
        grossKg: gross !== null ? round2(gross * s.pallets) : null,
        amount: l.unitPrice !== null ? round2(l.unitPrice * pieces) : null,
        packaging: [s],
      });
    }
  }
  return { ...doc, lines };
}

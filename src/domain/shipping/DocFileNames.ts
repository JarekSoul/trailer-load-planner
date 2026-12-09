/**
 * DocFileNames
 * Nombres de los documentos terminados, siempre por No. de envío:
 *   PL        → "GMP261136 PL.xlsx"
 *   CI        → "GMS261122 CI.xlsx"
 *   BOL       → "LZMX_BOL_261119.xlsx"   (envío sin el prefijo GMx)
 *   Etiquetas → "GMU261109 Label.xlsx"
 */

export type GeneratedDocType = 'pl' | 'ci' | 'bol' | 'etiquetas';

/** Extensión del template (.xlsx / .xlsm / .csv); .xlsx por defecto. */
function extensionFor(templateName?: string | null): string {
  return /\.(xlsm|xlsx|csv)$/i.exec(templateName ?? '')?.[1]?.toLowerCase() ?? 'xlsx';
}

/** "GMS261119" → "261119" */
export function invoiceDigits(invoiceNo: string): string {
  return invoiceNo.trim().replace(/^[A-Z]+/i, '');
}

export function docFileName(
  type: GeneratedDocType,
  invoiceNo: string,
  templateName?: string | null,
): string {
  const inv = invoiceNo.trim();
  const ext = extensionFor(templateName);
  switch (type) {
    case 'pl':
      return `${inv} PL.${ext}`;
    case 'ci':
      return `${inv} CI.${ext}`;
    case 'bol':
      return `LZMX_BOL_${invoiceDigits(inv)}.${ext}`;
    case 'etiquetas':
      return `${inv} Label.${ext}`;
  }
}

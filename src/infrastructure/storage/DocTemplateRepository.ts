/**
 * DocTemplateRepository
 * Stores and retrieves binary Excel templates per destination + document type.
 *
 * Key structure:
 *   tlp_doc_tmpl_v2_{destinationId}_{type}        → base-64 buffer
 *   tlp_doc_tmpl_name_v2_{destinationId}_{type}   → original filename string
 *
 * destinationId is a URL-safe slug derived from the destination name
 * (lowercase, spaces → underscores).
 */

export type DocTemplateType = 'etiquetas' | 'pl' | 'ci' | 'bol';

export const DOC_TEMPLATE_TYPES: DocTemplateType[] = ['etiquetas', 'pl', 'ci', 'bol'];

export const DOC_TEMPLATE_LABELS: Record<DocTemplateType, string> = {
  etiquetas: 'Etiquetas',
  pl: 'Documento PL',
  ci: 'Documento CI',
  bol: 'Documento BOL',
};

/** Convert a destination name to a stable localStorage-safe key segment. */
export function destSlug(destinationName: string): string {
  return destinationName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const TMPL_PREFIX = 'tlp_doc_tmpl_v2_';
const NAME_PREFIX = 'tlp_doc_tmpl_name_v2_';

function tmplKey(slug: string, type: DocTemplateType): string {
  return `${TMPL_PREFIX}${slug}_${type}`;
}
function nameKey(slug: string, type: DocTemplateType): string {
  return `${NAME_PREFIX}${slug}_${type}`;
}

/** Persist an ArrayBuffer as base-64 in localStorage. */
export function saveDocTemplate(
  destinationName: string,
  type: DocTemplateType,
  buffer: ArrayBuffer,
  originalFileName: string,
): void {
  const slug = destSlug(destinationName);
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  window.localStorage.setItem(tmplKey(slug, type), window.btoa(binary));
  window.localStorage.setItem(nameKey(slug, type), originalFileName);
}

/** Load a template as an ArrayBuffer, or null if none saved. */
export function loadDocTemplate(
  destinationName: string,
  type: DocTemplateType,
): ArrayBuffer | null {
  const b64 = window.localStorage.getItem(tmplKey(destSlug(destinationName), type));
  if (!b64) return null;
  try {
    const binary = window.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  } catch {
    return null;
  }
}

/** Returns the original filename saved for this slot, or null. */
export function getDocTemplateName(
  destinationName: string,
  type: DocTemplateType,
): string | null {
  return window.localStorage.getItem(nameKey(destSlug(destinationName), type));
}

/** Returns true if a template exists for this destination+type. */
export function hasDocTemplate(destinationName: string, type: DocTemplateType): boolean {
  return window.localStorage.getItem(tmplKey(destSlug(destinationName), type)) !== null;
}

/** Remove template + name for this destination+type. */
export function clearDocTemplate(destinationName: string, type: DocTemplateType): void {
  const slug = destSlug(destinationName);
  window.localStorage.removeItem(tmplKey(slug, type));
  window.localStorage.removeItem(nameKey(slug, type));
}

/** Remove ALL templates for a destination (all 4 types). */
export function clearAllDocTemplatesForDest(destinationName: string): void {
  for (const type of DOC_TEMPLATE_TYPES) {
    clearDocTemplate(destinationName, type);
  }
}

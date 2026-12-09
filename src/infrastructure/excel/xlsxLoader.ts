/**
 * xlsxLoader — SheetJS se descarga solo cuando hace falta (es el módulo más pesado del bundle).
 *
 * `XLSX` expone la misma API que `import * as XLSX from 'xlsx'`, pero lee de la librería ya cargada:
 * así las funciones síncronas de lectura/escritura no cambian de firma. Quien las llame desde la UI
 * debe hacer `await loadXlsx()` antes (los puntos de entrada ya lo hacen).
 */
import type * as XlsxModule from 'xlsx';

let lib: typeof XlsxModule | null = null;
let pending: Promise<typeof XlsxModule> | null = null;

/** Descarga (una sola vez) y deja lista la librería xlsx. */
export function loadXlsx(): Promise<typeof XlsxModule> {
  if (lib) return Promise.resolve(lib);
  pending ??= import('xlsx').then((m) => (lib = m));
  return pending;
}

function ready(): typeof XlsxModule {
  if (!lib) throw new Error('La librería xlsx aún no se ha cargado: llama a `await loadXlsx()` antes.');
  return lib;
}

export const XLSX = {
  read: ((...args: Parameters<typeof XlsxModule.read>) => ready().read(...args)) as typeof XlsxModule.read,
  write: ((...args: Parameters<typeof XlsxModule.write>) => ready().write(...args)) as typeof XlsxModule.write,
  get utils(): typeof XlsxModule.utils {
    return ready().utils;
  },
  get SSF(): typeof XlsxModule.SSF {
    return ready().SSF;
  },
};

export type { WorkBook } from 'xlsx';

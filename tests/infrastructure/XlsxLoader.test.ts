import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('xlsxLoader (carga bajo demanda)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('antes de cargar, las funciones síncronas avisan con un mensaje claro', async () => {
    const { parseGmLabelSpecs } = await import('@infrastructure/edi/GmLabelSpecs');
    expect(() => parseGmLabelSpecs(new ArrayBuffer(8))).toThrow(/loadXlsx/);
  });

  it('después de loadXlsx() leen y escriben igual que antes', async () => {
    const { loadXlsx, XLSX } = await import('@infrastructure/excel/xlsxLoader');
    await loadXlsx();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]), 'Hoja');
    const buffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const back = XLSX.read(buffer, { type: 'array' });
    expect(back.SheetNames).toEqual(['Hoja']);
    expect(XLSX.utils.sheet_to_json(back.Sheets['Hoja']!, { header: 1 })).toEqual([['a', 'b'], [1, 2]]);
  });

  it('cargar dos veces devuelve la misma librería', async () => {
    const { loadXlsx } = await import('@infrastructure/excel/xlsxLoader');
    const [a, b] = await Promise.all([loadXlsx(), loadXlsx()]);
    expect(a).toBe(b);
  });
});

/**
 * MonthlyPlansArchive — Excel mensual con los planes del día: una hoja por día.
 * Lo escribe el respaldo automático en la carpeta elegida (ver AutoBackup).
 */
import { buildMonthlySheets, monthlyFileName } from '@domain/shipping/GmMonthlyPlanSheets';
import { loadXlsx, XLSX } from '../excel/xlsxLoader';
import type { SavedGmPlan } from './GmPlanHistoryRepository';

export { monthlyFileName };

/** .xlsx del mes (una hoja por día con filas) o null si ningún día trae filas. */
export async function buildMonthlyPlansXlsx(plans: SavedGmPlan[]): Promise<Uint8Array | null> {
  const sheets = buildMonthlySheets(plans);
  if (sheets.length === 0) return null;
  await loadXlsx();
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.cells);
    ws['!cols'] = s.cells[0]!.map((_, i) => ({ wch: i === 4 || i === 5 ? 18 : 14 }));
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
}

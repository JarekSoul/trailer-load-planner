/**
 * GmMonthlyPlanSheets — contenido del Excel mensual de planes del día: una hoja por día.
 * Solo arma las tablas (arreglos de celdas); escribir el .xlsx es trabajo de infraestructura.
 */
import type { GmDailyPlanRow } from './GmDailyPlanRow';

export interface MonthlyPlanInput {
  /** "YYYY-MM-DD" */
  date: string;
  rows: GmDailyPlanRow[];
}

export interface MonthlySheet {
  /** Nombre de la hoja = la fecha del día. */
  name: string;
  cells: (string | number)[][];
}

export const MONTHLY_SHEET_HEADER = [
  'SN',
  'Cliente',
  'Cód. cliente EAS',
  'Cód. EAS',
  'Parte',
  'Parte Lizhong',
  'Piezas',
  'Fecha de entrega',
  'Remolques',
  'Destino GM',
  'Factura',
  'Camión',
] as const;

export const monthlyFileName = (month: string): string => `planes_diarios_${month}.xlsx`;

/** Una hoja por día con filas, en orden de fecha. Los días sin filas (solo consecutivos) no llevan hoja. */
export function buildMonthlySheets(plans: MonthlyPlanInput[]): MonthlySheet[] {
  return [...plans]
    .filter((p) => p.rows.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => ({
      name: p.date,
      cells: [
        [...MONTHLY_SHEET_HEADER],
        ...p.rows.map((r) => [
          r.sn,
          r.customer,
          r.easCustomerCode,
          r.easCode,
          r.partCode,
          r.lizhongCode,
          r.pieces,
          r.deliveryDate,
          r.trailerQty,
          r.gmDestination,
          r.invoiceNo,
          r.truckGroupKey,
        ]),
      ],
    }));
}

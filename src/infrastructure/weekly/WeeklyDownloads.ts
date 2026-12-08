/**
 * WeeklyDownloads — qué días tienen Plan del Día GM descargado (solo informativo).
 *
 * Ronda 4c: descargar NO bloquea ni congela nada. El plan semanal sigue siendo la fuente de
 * verdad y cualquier día (pasado, hoy o descargado) se puede editar. Descargar el plan del día D
 * guarda la información para la documentación de D (GmPlanHistoryRepository, por fecha); si
 * después el plan de D cambia, se avisa "Cambió después de descargar" para volver a descargar.
 */

import type { EdiOrder } from '../edi/EdiCsvAdapter';
import type { GmDailyPlanRow } from '../edi/GmDailyPlanExporter';
import { resolveGmDestination } from '../edi/GmCodeListAdapter';
import { getSavedGmPlan } from '../storage/GmPlanHistoryRepository';
import type { Ymd } from './WeekCalendar';
import { normPart } from './WeeklyPlanModel';

/** Filas del plan guardado → pedidos (mismo formato que los pedidos de un día). */
export function rowsToOrders(rows: GmDailyPlanRow[]): EdiOrder[] {
  return rows.map((r) => ({
    partCode: r.partCode,
    destinationId: r.gmDestination,
    destinationName: r.gmDestination,
    pieces: r.pieces,
  }));
}

/** "20261202" → "2026-12-02" */
export const ymdToIso = (ymd: Ymd): string => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

/** Último plan descargado de un día: cuándo, cuántas veces y qué llevaba (para documentos). */
export interface DownloadedDay {
  /** ISO timestamp de la última descarga. */
  downloadedAt: string | null;
  downloads: number;
  /** Lo que llevaba la última descarga (filas guardadas → pedidos). */
  orders: EdiOrder[];
}

/** Días con Plan del Día GM descargado (downloads > 0 y con filas). Solo informativo. */
export function downloadedDays(days: Ymd[]): Map<Ymd, DownloadedDay> {
  const out = new Map<Ymd, DownloadedDay>();
  for (const day of days) {
    const saved = getSavedGmPlan(ymdToIso(day));
    if (saved && saved.downloads > 0 && saved.rows.length > 0) {
      out.set(day, { downloadedAt: saved.downloadedAt, downloads: saved.downloads, orders: rowsToOrders(saved.rows) });
    }
  }
  return out;
}

/**
 * Firma de un conjunto de pedidos: parte + destino GM (igual que el exportador, que resuelve el
 * destino por nombre) → piezas, ordenado. Sirve para comparar el plan actual con lo descargado.
 */
export function ordersSignature(orders: EdiOrder[]): string {
  const acc = new Map<string, number>();
  for (const o of orders) {
    if (!(o.pieces > 0)) continue;
    const key = `${normPart(o.partCode)}|${resolveGmDestination(o.destinationName || o.destinationId).gmCode}`;
    acc.set(key, (acc.get(key) ?? 0) + o.pieces);
  }
  return Array.from(acc.entries())
    .map(([k, v]) => `${k}=${Math.round(v * 1000) / 1000}`)
    .sort()
    .join(';');
}

/** ¿El plan actual del día ya no es lo que se descargó? (hay que volver a descargar). */
export function changedSinceDownload(downloaded: Pick<DownloadedDay, 'orders'>, current: EdiOrder[]): boolean {
  return ordersSignature(downloaded.orders) !== ordersSignature(current);
}

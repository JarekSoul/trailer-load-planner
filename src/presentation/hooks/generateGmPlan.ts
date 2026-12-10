import type { PartNumber } from '@domain/entities';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { type GmCodeEntry } from '@domain/shipping/GmCodes';
import { type GmDailyPlanRow } from '@domain/shipping/GmDailyPlanRow';
import { exportGmDailyPlanWorkbookBlob, getSavedGmPlan, loadAuditLog, loadGmPlanHistory, loadPackagingExceptions, resolveStartCounters, recordChange, saveDownloadedGmPlan, takeSnapshot, type AuditLogEntry, type ChangeOrigin, type GmInvoiceCounters } from '@presentation/gateway';

export interface GenerateGmPlanInput {
  /** Fecha de entrega "YYYY-MM-DD" */
  iso: string;
  orders: EdiOrder[];
  gmCodes: GmCodeEntry[];
  parts: PartNumber[];
  /** Detalle opcional para la bitácora (p. ej. "Adelanto sáb 28 con sobrantes"). */
  auditDetails?: string;
  /** Pantalla desde donde se descargó (memoria de cambios). Por omisión, Plan del día. */
  origin?: ChangeOrigin;
}

export interface GenerateGmPlanResult {
  blob: Blob;
  rows: GmDailyPlanRow[];
  missingCodes: string[];
  startCounters: GmInvoiceCounters;
  nextCounters: GmInvoiceCounters;
  /** De dónde salieron los consecutivos de inicio. */
  counterSource: ReturnType<typeof resolveStartCounters>['source'];
  /** Primer día posterior que ya tenía plan descargado (sus folios podrían empalmarse). */
  laterSavedIso: string | null;
  auditEntries: AuditLogEntry[];
}

/**
 * Genera el Plan del Día GM de una fecha y lo guarda: consecutivos → Excel →
 * historial (plan descargado = plan guardado) → bitácora. La descarga y los avisos
 * quedan en cada pantalla.
 */
export async function generateAndSaveGmPlan(input: GenerateGmPlanInput): Promise<GenerateGmPlanResult> {
  const { iso, orders, gmCodes, parts, auditDetails, origin = 'plan-diario' } = input;
  // Foto del estado de trabajo antes de descargar/guardar el plan (para "Restaurar a este punto").
  const snapshotId = takeSnapshot(`Antes de descargar el Plan del Día GM ${iso}`, 'antes');
  const partCapacities = Object.fromEntries(parts.map((p) => [p.code, p.fillRule.piecesPerFullTrailer]));

  // Consecutivos de inicio: congelados si ya se descargó/fijó esta fecha,
  // si no, los que siguen al último plan guardado.
  const { counters: startCounters, source: counterSource } = resolveStartCounters(iso);

  const laterSavedIso =
    Object.values(loadGmPlanHistory())
      .filter((p) => p.date > iso && p.downloads > 0)
      .map((p) => p.date)
      .sort()[0] ?? null;

  const { blob, rows, missingCodes, nextCounters } = await exportGmDailyPlanWorkbookBlob({
    orders,
    gmCodes,
    deliveryDate: iso,
    counters: startCounters,
    partCapacities,
    exceptions: loadPackagingExceptions(iso),
  });

  // Descargar = documentos de ESA fecha: se guarda bajo `iso` (no "hoy"). Volver a descargar la misma
  // fecha sobrescribe sus filas (la memoria de cambios conserva lo anterior en `before`).
  const previous = getSavedGmPlan(iso);
  const prevDownloaded = previous && previous.downloads > 0 ? previous : null;
  saveDownloadedGmPlan(iso, startCounters, nextCounters, rows);

  const countersText = (['GMS', 'GMP', 'GMM', 'GMU'] as const)
    .filter((k) => nextCounters[k] > startCounters[k])
    .map((k) => `${k} ${startCounters[k]}→${nextCounters[k] - 1}`)
    .join(', ');
  recordChange({
    origin,
    action: 'PLAN_GENERATED',
    summary: `Plan GM (${iso}) ${prevDownloaded ? 'vuelto a descargar (documentos actualizados)' : 'generado, descargado y guardado'}: ${
      rows.length
    } filas${countersText ? ` · consecutivos ${countersText}` : ''}`,
    details: auditDetails,
    day: iso,
    before: prevDownloaded
      ? { rows: prevDownloaded.rows.length, pieces: prevDownloaded.rows.reduce((acc, r) => acc + r.pieces, 0), downloadedAt: prevDownloaded.downloadedAt }
      : undefined,
    after: { rows: rows.length, pieces: rows.reduce((acc, r) => acc + r.pieces, 0) },
    snapshotId: snapshotId ?? undefined,
    snapshotWhen: 'antes',
  });
  const auditEntries = loadAuditLog();

  return { blob, rows, missingCodes, startCounters, nextCounters, counterSource, laterSavedIso, auditEntries };
}

/** Aviso cuando faltan códigos EAS/Lizhong, o el de éxito; mismo texto en Plan diario y en el planeador. */
export function gmPlanResultNotice(
  iso: string,
  rows: GmDailyPlanRow[],
  missingCodes: string[],
): { type: 'success' | 'info'; text: string } {
  return missingCodes.length > 0
    ? {
        type: 'info',
        text: `Plan GM generado (${rows.length} filas). Sin código EAS/Lizhong en base: ${missingCodes.join(', ')}`,
      }
    : { type: 'success', text: `Plan del día GM (${iso}) generado con ${rows.length} filas.` };
}

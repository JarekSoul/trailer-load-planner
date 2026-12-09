import { useCallback, useRef } from 'react';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { getSavedGmPlan, loadGmCodeList, weeklyDayToOrders, ymdToIso } from '@presentation/gateway';
import { generateAndSaveGmPlan, gmPlanResultNotice } from '../../hooks/generateGmPlan';
import { downloadBlob, gmDailyPlanFileName } from '../../hooks/useExcelImport';
import { useCatalogStore } from '../../stores/useCatalogStore';
import { useWeeklyPlanStore } from '../../stores/useWeeklyPlanStore';
import { dayLabel } from './weekLabels';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * Descarga el Plan del Día GM de un día del planeador, igual que Plan diario. Lo descargado del
 * día D queda guardado como la información de documentos de D (volver a descargar la actualiza).
 */
export function useWeeklyDownload(onNotify: Notify): { downloadDay: (day: Ymd) => Promise<void> } {
  // Un segundo clic mientras se genera el Excel se ignora.
  const busy = useRef(false);

  const downloadDay = useCallback(
    async (day: Ymd) => {
      if (busy.current) return;
      const gmCodes = loadGmCodeList();
      if (gmCodes.length === 0) {
        onNotify('error', 'Primero carga la base de datos "lista de codigos CS PZ LZMX".');
        return;
      }
      const { plan } = useWeeklyPlanStore.getState();
      const orders = weeklyDayToOrders(plan, day);
      if (orders.length === 0) {
        onNotify('error', `El ${dayLabel(day)} no tiene camiones con carga.`);
        return;
      }

      const iso = ymdToIso(day);
      busy.current = true;
      try {
        const { blob, rows, missingCodes, counterSource, laterSavedIso } = await generateAndSaveGmPlan({
          iso,
          orders,
          gmCodes,
          parts: useCatalogStore.getState().parts,
          origin: 'planeador',
        });
        downloadBlob(blob, gmDailyPlanFileName(iso));
        useWeeklyPlanStore.getState().refreshDownloads();

        const notice = gmPlanResultNotice(iso, rows, missingCodes);
        onNotify(notice.type, notice.text);

        if (laterSavedIso) {
          onNotify(
            'info',
            `Ojo: el plan del ${dayLabel(laterSavedIso.replace(/-/g, ''))} ya estaba generado. Revisa que sus consecutivos no se empalmen.`,
          );
        }

        if (counterSource === 'previous-day') {
          // El planeador no tiene "no se embarca": solo cuentan los días anteriores con camiones cargados.
          const skipped = plan.days.find((d) => {
            if (d >= day || weeklyDayToOrders(plan, d).length === 0) return false;
            const saved = getSavedGmPlan(ymdToIso(d));
            return !saved || saved.downloads === 0;
          });
          if (skipped) {
            onNotify(
              'info',
              `Ojo: el ${dayLabel(skipped)} no se ha descargado; los folios siguen del último plan guardado`,
            );
          }
        }
      } catch (err) {
        onNotify('error', err instanceof Error ? err.message : 'Error al generar el plan del día GM.');
      } finally {
        busy.current = false;
      }
    },
    [onNotify],
  );

  return { downloadDay };
}

/**
 * Páginas que se descargan solo al abrirse (el Planeador semanal, que es la pestaña inicial,
 * va en el paquete principal). `preloadPages()` las trae en tiempo libre para que cambiar de
 * pestaña sea instantáneo sin haber cargado todo al arrancar.
 */
import { lazy } from 'react';

const loaders = {
  DailyPlanPage: () => import('@presentation/pages/DailyPlanPage').then((m) => ({ default: m.DailyPlanPage })),
  DailySummaryPage: () => import('@presentation/pages/DailySummaryPage').then((m) => ({ default: m.DailySummaryPage })),
  DocumentacionPage: () => import('@presentation/pages/DocumentacionPage').then((m) => ({ default: m.DocumentacionPage })),
  FillRulesPage: () => import('@presentation/pages/FillRulesPage').then((m) => ({ default: m.FillRulesPage })),
  HistoryPage: () => import('@presentation/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
};

export const DailyPlanPage = lazy(loaders.DailyPlanPage);
export const DailySummaryPage = lazy(loaders.DailySummaryPage);
export const DocumentacionPage = lazy(loaders.DocumentacionPage);
export const FillRulesPage = lazy(loaders.FillRulesPage);
export const HistoryPage = lazy(loaders.HistoryPage);

/** Descarga las páginas diferidas cuando el navegador está libre. */
export function preloadPages(): void {
  const run = () => {
    for (const load of Object.values(loaders)) void load();
  };
  const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run);
  else window.setTimeout(run, 1500);
}

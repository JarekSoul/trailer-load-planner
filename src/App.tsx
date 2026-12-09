import { Suspense, useEffect, useState } from 'react';
import { EdiImportModal } from '@presentation/components/shared/EdiImportModal';
import { ExcelImportModal } from '@presentation/components/shared/ExcelImportModal';
import { ChunkErrorBoundary } from '@presentation/components/shared/ChunkErrorBoundary';
import { Layout, type AppTab } from '@presentation/components/shared/Layout';
import { WelcomeGuide } from '@presentation/components/shared/WelcomeGuide';
import { StorageWarning } from '@presentation/components/shared/StorageWarning';
import { AutoBackupBanner } from '@presentation/components/shared/AutoBackupBanner';
import { Toast, type ToastMessage } from '@presentation/components/shared/Toast';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';
import { DailyPlanPage, DailySummaryPage, DocumentacionPage, FillRulesPage, HistoryPage, preloadPages } from '@presentation/lazyPages';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
// Sincronía en vivo Plan del día ↔ Planeador semanal (llena los ganchos de los stores).
import '@presentation/stores/boardWeeklySync';

export function App() {
  const { loaded, initialize } = useCatalogStore();
  const [activeTab, setActiveTab] = useState<AppTab>('weekly-planner');
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [ediModalOpen, setEdiModalOpen] = useState(false);
  const [dockMode, setDockMode] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    preloadPages();
  }, []);

  const notify = (type: ToastMessage['type'], text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  if (!loaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Cargando catálogo y reglas de llenado...
      </div>
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onOpenExcelImport={() => setExcelModalOpen(true)}
      onOpenEdiImport={() => setEdiModalOpen(true)}
      dockMode={dockMode}
      onToggleDockMode={() => setDockMode((v) => !v)}
    >
      <StorageWarning />
      <AutoBackupBanner />
      <WelcomeGuide onGo={setActiveTab} />
      {activeTab === 'weekly-planner' && <WeeklyPlannerPage onNotify={notify} />}
      <ChunkErrorBoundary>
        <Suspense fallback={<div className="p-6 text-sm text-slate-500">Cargando…</div>}>
          {activeTab === 'fill-rules' && (
            <FillRulesPage
              onOpenExcelImport={() => setExcelModalOpen(true)}
              onNotify={notify}
            />
          )}
          {activeTab === 'daily-plan' && (
            <DailyPlanPage onOpenEdiImport={() => setEdiModalOpen(true)} onNotify={notify} />
          )}
          {activeTab === 'resumen' && <DailySummaryPage onNotify={notify} />}
          {activeTab === 'documentacion' && <DocumentacionPage onNotify={notify} />}
          {activeTab === 'historial' && <HistoryPage onNotify={notify} />}
        </Suspense>
      </ChunkErrorBoundary>

      <ExcelImportModal
        open={excelModalOpen}
        onClose={() => setExcelModalOpen(false)}
        onImported={(msg) => notify('success', msg)}
      />

      <EdiImportModal
        open={ediModalOpen}
        onClose={() => setEdiModalOpen(false)}
        onApplied={(msg) => {
          setEdiModalOpen(false);
          setActiveTab('daily-plan');
          notify('success', msg);
        }}
      />

      <Toast toast={toast} onClose={() => setToast(null)} />
    </Layout>
  );
}

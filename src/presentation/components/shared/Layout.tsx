import type { ReactNode } from 'react';
import { FileSpreadsheet, FileText, Maximize2, Minimize2, Truck } from 'lucide-react';
import { Tabs, type TabOption } from './Tabs';

export type AppTab = 'weekly-planner' | 'fill-rules' | 'daily-plan' | 'resumen' | 'documentacion' | 'historial';

interface LayoutProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onOpenExcelImport: () => void;
  onOpenEdiImport: () => void;
  dockMode: boolean;
  onToggleDockMode: () => void;
  children: ReactNode;
}

const TABS: TabOption<AppTab>[] = [
  { id: 'weekly-planner', label: 'Planeador semanal' },
  { id: 'fill-rules', label: 'Reglas de llenado' },
  { id: 'daily-plan', label: 'Plan del día' },
  { id: 'resumen', label: 'Resumen del día' },
  { id: 'documentacion', label: 'Documentación' },
  { id: 'historial', label: 'Historial' },
];

export function Layout({
  activeTab,
  onTabChange,
  onOpenExcelImport,
  onOpenEdiImport,
  dockMode,
  onToggleDockMode,
  children,
}: LayoutProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Truck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">
                Weekly Load Planner by Jarek Alejandro
              </h1>
              <p className="text-xs text-slate-500">
                Fracción de piso · Regla LIFO · Auto-acomodo editable
              </p>
            </div>
          </div>

          <Tabs tabs={TABS} activeTab={activeTab} onChange={onTabChange} />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenEdiImport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              <FileText className="h-4 w-4" />
              EDI / CSV
            </button>
            <button
              type="button"
              onClick={onOpenExcelImport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Excel
            </button>
            <button
              type="button"
              onClick={onToggleDockMode}
              title="Modo pantalla completa para el andén"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              {dockMode ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              <span className="hidden sm:inline">{dockMode ? 'Salir andén' : 'Modo andén'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className={dockMode ? 'mx-auto max-w-full px-4 py-4' : 'mx-auto max-w-7xl px-4 py-5 sm:px-6'}>
        {children}
      </main>
    </div>
  );
}

import { useState } from 'react';
import { AlertCircle, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import type { OrderImportMode } from '@application/use-cases';
import { useExcelImport } from '../../hooks/useExcelImport';

interface ExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (message: string) => void;
}

export function ExcelImportModal({ open, onClose, onImported }: ExcelImportModalProps) {
  const { preview, isParsing, importErrors, parseFile, applyImport, downloadTemplate, resetPreview } =
    useExcelImport();
  const [orderMode, setOrderMode] = useState<OrderImportMode>('replace');

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await parseFile(file);
  };

  const handleConfirm = async () => {
    const result = await applyImport(orderMode);
    if (!result) return;
    onImported(
      `Importado: ${result.mergedParts.length} partes, ${result.resultingOrders.length} pedidos válidos` +
        (result.errors.length > 0 ? ` (${result.errors.length} advertencias)` : '.'),
    );
    if (result.errors.length === 0) {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
            <h2 className="text-lg font-semibold text-slate-900">Importar desde Excel (.xlsx)</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              resetPreview();
              onClose();
            }}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs text-slate-600">
              <p className="font-semibold text-slate-800">Plantilla compatible</p>
              <p>Hojas: Catalogo_Partes, Destinos, Tipos_Trailer, Pedidos_Dia.</p>
            </div>
            <button
              type="button"
              onClick={downloadTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Download className="h-4 w-4" />
              Descargar plantilla (50 pedidos)
            </button>
          </div>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 px-4 py-6 text-center hover:border-blue-400 hover:bg-blue-50/40">
            <Upload className="h-6 w-6 text-blue-600" />
            <span className="mt-2 text-sm font-medium text-slate-700">
              {isParsing ? 'Leyendo archivo Excel...' : 'Selecciona un archivo .xlsx o .xls'}
            </span>
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {preview && (
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-800">Resumen detectado</h3>
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Partes (merge)</div>
                  <div className="text-base font-bold text-slate-900">{preview.parts.length}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Destinos</div>
                  <div className="text-base font-bold text-slate-900">
                    {preview.destinations.length}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Tipos trailer</div>
                  <div className="text-base font-bold text-slate-900">
                    {preview.trailerTypes.length}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Pedidos</div>
                  <div className="text-base font-bold text-slate-900">{preview.orders.length}</div>
                </div>
              </div>

              {preview.orders.length > 0 && (
                <div className="space-y-1.5 pt-1 text-xs">
                  <p className="font-medium text-slate-700">
                    ¿Cómo aplicar los pedidos importados?
                  </p>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="orderMode"
                        checked={orderMode === 'replace'}
                        onChange={() => setOrderMode('replace')}
                      />
                      Reemplazar pedidos actuales
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="orderMode"
                        checked={orderMode === 'merge'}
                        onChange={() => setOrderMode('merge')}
                      />
                      Sumar a los ya capturados
                    </label>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetPreview}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Aplicar importación
                </button>
              </div>
            </div>
          )}

          {importErrors.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                <AlertCircle className="h-4 w-4 text-amber-600" />
                Reporte de errores por fila ({importErrors.length})
              </div>
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-amber-800">
                {importErrors.map((err, i) => (
                  <li key={`${err.sheet}-${err.row}-${i}`}>
                    <span className="font-semibold">
                      [{err.sheet} fila {err.row}]
                    </span>{' '}
                    {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

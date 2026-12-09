import { captureCumFromDeljit } from '@presentation/gateway';
import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  FastForward,
  FileText,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { canAdvanceTo, ruleTruckCapacity } from '@domain/shipping/GmShippingRules';
import { findGmCodeEntry } from '@domain/shipping/GmCodes';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { ediForwardNotice, type EdiDemandDiff } from '@domain/shipping/EdiDemandDiff';
import { todayYYYYMMDD, type EdiParseResult } from '@domain/shipping/EdiPlanning';
import { loadGmCodeList, loadXlsx, parseEdiFiles, type ParseFileInput } from '@presentation/gateway';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore, type DailyOrderItem } from '@presentation/stores/usePlanStore';
import { advancePresets, nTrucksPieces } from './ediAdvancePresets';
import { filterRejectedDemand } from './ediRejections';

interface EdiImportModalProps {
  open: boolean;
  onClose: () => void;
  onApplied: (message: string) => void;
}

function formatDisplayDate(yyyymmdd: string): string {
  if (yyyymmdd.length !== 8) return yyyymmdd;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function isSupportedEdiFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.csv') || lower.endsWith('.xlsm') || lower.endsWith('.xlsx');
}

export function EdiImportModal({ open, onClose, onApplied }: EdiImportModalProps) {
  const { parts, destinations, addDestination } = useCatalogStore();
  const applyEdi = usePlanStore((st) => st.applyEdi);

  const [isParsing, setIsParsing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFileNames, setSelectedFileNames] = useState<string[]>([]);
  const [parseResult, setParseResult] = useState<EdiParseResult | null>(null);
  const [rejectedKeys, setRejectedKeys] = useState<Set<string>>(new Set());
  const [wantAdvance, setWantAdvance] = useState(false);
  const [advanceQuantities, setAdvanceQuantities] = useState<Record<string, number>>({});
  /** Campo "___ camiones" por fila (texto tal cual se escribe). */
  const [truckCounts, setTruckCounts] = useState<Record<string, string>>({});

  if (!open) return null;

  const todayCode = todayYYYYMMDD();
  const todayIso = formatDisplayDate(todayCode);

  const resetState = () => {
    setSelectedFileNames([]);
    setParseResult(null);
    setRejectedKeys(new Set());
    setWantAdvance(false);
    setAdvanceQuantities({});
    setTruckCounts({});
    setIsDragging(false);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const processFiles = async (files: File[]) => {
    const validFiles = files.filter((f) => isSupportedEdiFile(f.name));
    if (validFiles.length === 0) return;

    setSelectedFileNames(validFiles.map((f) => f.name));
    setIsParsing(true);
    setRejectedKeys(new Set());
    setWantAdvance(false);
    setAdvanceQuantities({});
    setTruckCounts({});

    try {
      const inputs: ParseFileInput[] = await Promise.all(
        validFiles.map(async (f) => ({
          fileName: f.name,
          buffer: await f.arrayBuffer(),
        })),
      );
      const knownParts = new Set(parts.map((p) => p.code));
      await loadXlsx();
      const result = parseEdiFiles(inputs, todayCode, knownParts);
      setParseResult(result);
      try {
        // El EDI diario también trae el acumulado enviado: se guarda para el ASN
        captureCumFromDeljit(
          inputs.filter((i) => /\.csv$/i.test(i.fileName)).map((i) => new TextDecoder('utf-8').decode(i.buffer)),
        );
      } catch {
        /* el acumulado es un extra: nunca debe romper la importación del EDI */
      }
    } finally {
      setIsParsing(false);
    }
  };

  const handleFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    await processFiles(Array.from(fileList));
    e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0) {
      await processFiles(dropped);
    }
  };

  const setAdvanceQty = (key: string, qty: number, maxQty: number) => {
    const clamped = Math.max(0, Math.min(maxQty, Math.floor(Number.isNaN(qty) ? 0 : qty)));
    setAdvanceQuantities((prev) => ({ ...prev, [key]: clamped }));
  };

  const activeTodayOrders = parseResult
    ? parseResult.orders.filter((o) => !rejectedKeys.has(`${o.partCode}|||${o.destinationId}`))
    : [];

  const activeWeeklyOrdersAll = parseResult
    ? parseResult.weeklyOrders.filter((w) => !rejectedKeys.has(`${w.partCode}|||${w.destinationId}`))
    : [];
  // Destinos sin adelanto (ej. Springhill / Factory Zero: solo lo que piden)
  const activeWeeklyOrders = activeWeeklyOrdersAll.filter((w) => canAdvanceTo(w.destinationName));
  const noAdvanceDestinations = Array.from(
    new Set(
      activeWeeklyOrdersAll
        .filter((w) => !canAdvanceTo(w.destinationName))
        .map((w) => w.destinationName),
    ),
  );

  const totalAdvancedPieces =
    wantAdvance && parseResult
      ? activeWeeklyOrders.reduce((sum, w) => {
          const key = `${w.partCode}|||${w.destinationId}`;
          return sum + (advanceQuantities[key] ?? 0);
        }, 0)
      : 0;

  // Ronda 6: un EDI sin pedidos para hoy también se aplica (actualiza la demanda de hoy en adelante:
  // si hoy ya no piden nada, eso es lo real). Solo se necesita haber leído al menos un archivo.
  const canApply = parseResult !== null && parseResult.filesProcessed > 0;

  const gmCodes = loadGmCodeList();
  const partsMap = new Map(parts.map((p) => [p.code, p.fillRule.piecesPerFullTrailer]));

  const getPartCapacity = (partCode: string, destName: string): number => {
    const fromRule = ruleTruckCapacity(partCode, destName);
    if (fromRule) return fromRule;
    const fromCatalog = partsMap.get(partCode);
    if (fromCatalog && fromCatalog > 0) return fromCatalog;
    const fromGm = findGmCodeEntry(gmCodes, partCode, destName)?.piecesPerTrailer;
    return fromGm && fromGm > 0 ? fromGm : 0;
  };

  const rejectOrder = (partCode: string, destinationId: string) => {
    const key = `${partCode}|||${destinationId}`;
    setRejectedKeys((prev) => new Set(prev).add(key));
    setAdvanceQuantities((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const rejectDestination = (destinationId: string) => {
    if (!parseResult) return;
    setRejectedKeys((prev) => {
      const next = new Set(prev);
      for (const o of [...parseResult.orders, ...parseResult.weeklyOrders]) {
        if (o.destinationId === destinationId) {
          next.add(`${o.partCode}|||${o.destinationId}`);
        }
      }
      return next;
    });
  };

  const handleApply = async () => {
    if (!parseResult || !canApply) return;
    setIsApplying(true);
    try {
      const mergedMap = new Map<string, EdiOrder>();
      for (const order of activeTodayOrders) {
        const key = `${order.partCode}|||${order.destinationId}`;
        mergedMap.set(key, { ...order });
      }

      if (wantAdvance) {
        for (const w of activeWeeklyOrders) {
          const key = `${w.partCode}|||${w.destinationId}`;
          const advQty = advanceQuantities[key] ?? 0;
          if (advQty <= 0) continue;
          const existing = mergedMap.get(key);
          if (existing) {
            existing.pieces += advQty;
          } else {
            mergedMap.set(key, {
              partCode: w.partCode,
              destinationName: w.destinationName,
              destinationId: w.destinationId,
              pieces: advQty,
            });
          }
        }
      }

      const combinedOrders = Array.from(mergedMap.values());
      const existingIds = new Set(destinations.map((d) => d.id));
      const uniqueDestinations = new Map<string, string>();
      for (const order of combinedOrders) {
        if (!uniqueDestinations.has(order.destinationId)) {
          uniqueDestinations.set(order.destinationId, order.destinationName);
        }
      }

      const resolvedIds = new Map<string, string>();
      for (const [slugId, destName] of uniqueDestinations) {
        if (existingIds.has(slugId)) {
          resolvedIds.set(slugId, slugId);
        } else {
          const created = await addDestination(destName);
          resolvedIds.set(slugId, created.id);
          existingIds.add(created.id);
        }
      }

      const dailyOrders: DailyOrderItem[] = combinedOrders.map((order) => ({
        date: todayIso,
        partCode: order.partCode,
        pieces: order.pieces,
        destinationId: resolvedIds.get(order.destinationId) ?? order.destinationId,
      }));

      // Reemplaza la demanda de hoy en adelante (lo anterior queda como historial); el tablero y los
      // camiones/moves del planeador se conservan.
      const entry = applyEdi({
        todayIso,
        dailyOrders,
        todayOrders: combinedOrders,
        tomorrowOrders: parseResult.tomorrowOrders,
        originalTodayOrders: parseResult.orders,
        upcomingDays: parseResult.upcomingDays,
        loadedFor: todayYYYYMMDD(),
        demandByDate: filterRejectedDemand(parseResult.demandByDate, rejectedKeys),
        fileNames: selectedFileNames,
        advancedPieces: totalAdvancedPieces,
      });

      const advNote =
        totalAdvancedPieces > 0
          ? ` (+${totalAdvancedPieces.toLocaleString('es-MX')} pzs adelantadas)`
          : '';
      const msg = `EDI aplicado: ${dailyOrders.length} pedidos (${parseResult.filesProcessed} archivo${parseResult.filesProcessed === 1 ? '' : 's'})${advNote}. ${ediForwardNotice((entry.diff as EdiDemandDiff | undefined) ?? { changes: [] }, todayCode)}`;
      resetState();
      onApplied(msg);
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-blue-600" />
            <h2 className="text-lg font-semibold text-slate-900">
              Importar pedidos EDI (.csv / .xlsm)
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-blue-600" />
              <span>
                Filtro automático para hoy:{' '}
                <strong className="font-semibold">
                  {todayIso} ({todayCode})
                </strong>{' '}
                en columna <code className="rounded bg-blue-100 px-1">Forecast_Date</code> (AI)
              </span>
            </div>
            <span className="text-blue-700">
              Columnas: K (Destino) · Y (Parte) · AI (Fecha) · AJ (Cantidad)
            </span>
          </div>

          <label
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition ${
              isDragging
                ? 'border-blue-600 bg-blue-50'
                : 'border-slate-300 hover:border-blue-400 hover:bg-blue-50/40'
            }`}
          >
            <Upload className="h-6 w-6 text-blue-600" />
            <span className="mt-2 text-sm font-medium text-slate-700">
              {isParsing
                ? 'Leyendo archivos EDI...'
                : isDragging
                  ? 'Suelta los archivos aquí para cargarlos'
                  : 'Arrastra aquí o haz clic para seleccionar archivos .csv o .xlsm'}
            </span>
            <span className="mt-1 text-xs text-slate-500">
              Puedes subir varios archivos a la vez; las cantidades repetidas se sumarán.
            </span>
            <input
              type="file"
              accept=".csv,.xlsm,.xlsx"
              multiple
              onChange={handleFilesChange}
              className="hidden"
            />
          </label>

          {selectedFileNames.length > 0 && (
            <div className="text-xs text-slate-600">
              <span className="font-medium text-slate-700">Archivos seleccionados: </span>
              {selectedFileNames.join(', ')}
            </div>
          )}

          {parseResult && (
            <div className="space-y-4 rounded-xl border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-800">Vista previa de pedidos</h3>

              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Archivos leídos</div>
                  <div className="text-base font-bold text-slate-900">
                    {parseResult.filesProcessed}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Filas de hoy</div>
                  <div className="text-base font-bold text-slate-900">{parseResult.rowsFound}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Pedidos hoy</div>
                  <div className="text-base font-bold text-slate-900">
                    {parseResult.orders.length}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Disponibles semana</div>
                  <div className="text-base font-bold text-blue-700">
                    {parseResult.weeklyOrders.length}
                  </div>
                </div>
              </div>

              {parseResult.unknownParts.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    Números de parte sin regla de llenado en catálogo ({parseResult.unknownParts.length})
                  </div>
                  <p className="mt-1 text-amber-800">
                    Se incluirán en la lista, pero deberás configurar su regla de llenado antes de
                    planear: {parseResult.unknownParts.join(', ')}
                  </p>
                </div>
              )}

              {parseResult.errors.length > 0 && (
                <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertCircle className="h-4 w-4 text-red-600" />
                    Errores al leer archivos ({parseResult.errors.length})
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-red-800">
                    {parseResult.errors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {activeTodayOrders.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-medium text-slate-600">Rechazar destino completo:</span>
                    {Array.from(
                      new Map(
                        activeTodayOrders.map((o) => [o.destinationId, o.destinationName]),
                      ).entries(),
                    ).map(([destId, destName]) => (
                      <button
                        key={destId}
                        type="button"
                        onClick={() => rejectDestination(destId)}
                        className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        {destName}
                      </button>
                    ))}
                    {rejectedKeys.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setRejectedKeys(new Set())}
                        className="ml-auto text-blue-600 hover:underline"
                      >
                        Restaurar rechazados ({rejectedKeys.size})
                      </button>
                    )}
                  </div>
                  <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left font-semibold text-slate-700">
                        <tr>
                          <th className="px-3 py-2">Número de parte</th>
                          <th className="px-3 py-2">Destino</th>
                          <th className="px-3 py-2 text-right">Piezas hoy</th>
                          <th className="px-3 py-2 text-right">Quitar</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {activeTodayOrders.map((order) => {
                          const isUnknown = parseResult.unknownParts.includes(order.partCode);
                          return (
                            <tr key={`${order.partCode}-${order.destinationId}`}>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {order.partCode}
                                {isUnknown && (
                                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                    Sin regla
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-slate-700">{order.destinationName}</td>
                              <td className="px-3 py-2 text-right font-semibold text-slate-900">
                                {order.pieces.toLocaleString('es-MX')}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <button
                                  type="button"
                                  aria-label={`Rechazar ${order.partCode} ${order.destinationName}`}
                                  onClick={() => rejectOrder(order.partCode, order.destinationId)}
                                  className="inline-flex items-center justify-center rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <p className="rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-600">
                  No se encontraron filas con fecha de hoy ({todayCode}) y cantidad mayor a 0.
                </p>
              )}

              {/* Opción para adelantar pedidos de la semana correspondiente */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={wantAdvance}
                    disabled={parseResult.weeklyOrders.length === 0}
                    onChange={(e) => setWantAdvance(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <FastForward className="h-4 w-4 text-blue-600" />
                  <span>
                    ¿Quieres adelantar pedidos de esta semana? (hasta el{' '}
                    {formatDisplayDate(parseResult.weekEnd)})
                  </span>
                  {parseResult.weeklyOrders.length === 0 && (
                    <span className="font-normal text-slate-500">
                      — Sin pedidos restantes en la semana
                    </span>
                  )}
                </label>

                {wantAdvance && noAdvanceDestinations.length > 0 && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Sin adelanto (solo lo que piden): {noAdvanceDestinations.join(', ')}
                  </p>
                )}
                {wantAdvance && activeWeeklyOrders.length > 0 && (
                  <div className="mt-3 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left font-semibold text-slate-700">
                        <tr>
                          <th className="px-3 py-2">No. Parte</th>
                          <th className="px-3 py-2">Destino</th>
                          <th className="px-3 py-2 text-right">Disponible semana</th>
                          <th className="px-3 py-2">¿Cuánto adelantar? / Llenar camión</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeWeeklyOrders.map((w) => {
                          const key = `${w.partCode}|||${w.destinationId}`;
                          const currentVal = advanceQuantities[key] ?? 0;
                          const todayOrder = activeTodayOrders.find(
                            (o) =>
                              o.partCode === w.partCode && o.destinationId === w.destinationId,
                          );
                          const todayPieces = todayOrder?.pieces ?? 0;
                          const capacity = getPartCapacity(w.partCode, w.destinationName);

                          const quick = advancePresets(todayPieces, capacity, w.pieces);
                          const nText = truckCounts[key] ?? '';
                          const nPieces = nTrucksPieces(todayPieces, capacity, w.pieces, Number(nText));
                          const presets = [
                            { label: '0', value: 0 },
                            { label: 'Todo', value: w.pieces },
                          ];
                          const truckPresets = [
                            { label: 'Medio camión', value: quick.half },
                            { label: 'Camión completo', value: quick.full },
                            { label: '2 camiones', value: quick.two },
                          ].filter((p): p is { label: string; value: number } => p.value !== undefined);
                          return (
                            <tr key={key}>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                <div>{w.partCode}</div>
                                <div className="text-[10px] font-normal text-slate-400">
                                  {w.dates.map(formatDisplayDate).join(', ')}
                                  {capacity > 0 && ` · ${capacity.toLocaleString('es-MX')}/cam`}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-slate-700">{w.destinationName}</td>
                              <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
                                {w.pieces.toLocaleString('es-MX')}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {presets.map((p) => {
                                    const active = currentVal === p.value;
                                    return (
                                      <button
                                        key={p.label}
                                        type="button"
                                        onClick={() => setAdvanceQty(key, p.value, w.pieces)}
                                        className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                                          active
                                            ? 'bg-blue-600 text-white'
                                            : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                        }`}
                                      >
                                        {p.label}
                                      </button>
                                    );
                                  })}
                                  {truckPresets.map((p) => (
                                    <button
                                      key={p.label}
                                      type="button"
                                      onClick={() => setAdvanceQty(key, p.value, w.pieces)}
                                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                                        currentVal === p.value
                                          ? 'bg-emerald-600 text-white'
                                          : 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                      }`}
                                    >
                                      <Truck className="h-3 w-3" />
                                      {`${p.label} (+${p.value.toLocaleString('es-MX')})`}
                                    </button>
                                  ))}
                                  {capacity > 0 && (
                                    <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                      <input
                                        type="number"
                                        min={3}
                                        step={1}
                                        placeholder="3"
                                        aria-label={`Camiones de ${w.partCode} ${w.destinationName}`}
                                        value={nText}
                                        onChange={(e) => {
                                          const text = e.target.value;
                                          setTruckCounts((prev) => ({ ...prev, [key]: text }));
                                          const pieces = nTrucksPieces(todayPieces, capacity, w.pieces, Number(text));
                                          if (pieces !== undefined) setAdvanceQty(key, pieces, w.pieces);
                                        }}
                                        className="w-12 rounded border border-slate-300 px-1.5 py-0.5 text-right text-xs tabular-nums focus:border-blue-500 focus:outline-none"
                                      />
                                      camiones
                                      {nPieces !== undefined && (
                                        <span
                                          className={`font-semibold ${currentVal === nPieces ? 'text-emerald-700' : 'text-slate-500'}`}
                                        >{`(+${nPieces.toLocaleString('es-MX')})`}</span>
                                      )}
                                    </label>
                                  )}
                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                    <input
                                      type="number"
                                      min={0}
                                      max={w.pieces}
                                      aria-label={`Adelantar ${w.partCode} ${w.destinationName}`}
                                      value={currentVal}
                                      onChange={(e) =>
                                        setAdvanceQty(key, Number(e.target.value), w.pieces)
                                      }
                                      className="w-20 rounded border border-slate-300 px-2 py-0.5 text-right text-xs font-semibold tabular-nums focus:border-blue-500 focus:outline-none"
                                    />
                                    pzs
                                  </label>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                <div className="text-xs text-slate-600">
                  {totalAdvancedPieces > 0 && (
                    <span>
                      Adelanto seleccionado:{' '}
                      <strong className="text-blue-700">
                        +{totalAdvancedPieces.toLocaleString('es-MX')} piezas
                      </strong>
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={resetState}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Limpiar
                  </button>
                  <button
                    type="button"
                    disabled={!canApply || isApplying}
                    onClick={handleApply}
                    className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isApplying ? 'Aplicando...' : 'Aplicar al plan del día'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { AlertTriangle, CalendarRange } from 'lucide-react';
import { type EdiOrder } from '@domain/shipping/EdiOrder';
import { type GmCodeEntry } from '@domain/shipping/GmCodes';
import { todayYYYYMMDD, upcomingPlanningDays } from '@domain/shipping/EdiPlanning';
import { appendAuditLog, container, loadXlsx, loadAuditLog, loadGmCodeList, loadGmPlanTemplate, parseGmCodeListFile, parseGmLabelSpecs, saveGmLabelSpecs, saveGmCodeList, saveGmPlanTemplate, setManualStartCounters, type AuditLogEntry, type GmInvoiceCounters, type SavedGmPlan, writeGmDailyPlanRowsToBlob } from '@presentation/gateway';
import { DownloadBadge } from '@presentation/components/weekly/DownloadBadge';
import { generateAndSaveGmPlan, gmPlanResultNotice } from '@presentation/hooks/generateGmPlan';
import { downloadBlob, gmDailyPlanFileName } from '@presentation/hooks/useExcelImport';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { boardLinkedDay, findDestinationForGm, usePlanStore, type BoardEditResult } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { formatYmdToIso, dayName } from '@presentation/features/dailyplan/dailyPlanHelpers';
import { DroppableTrailerCard } from '@presentation/features/dailyplan/DroppableTrailerCard';
import { UnassignedTray } from '@presentation/features/dailyplan/UnassignedTray';
import { useDailyPlanDerived } from '@presentation/features/dailyplan/useDailyPlanDerived';
import { AuditLogPanel } from '@presentation/features/dailyplan/AuditLogPanel';
import { GmPlanPanel } from '@presentation/features/dailyplan/GmPlanPanel';
import { PackagingExceptionsPanel } from '@presentation/features/packaging/PackagingExceptionsPanel';
import { OrdersEditor } from '@presentation/features/dailyplan/OrdersEditor';
import { PlanControlBar } from '@presentation/features/dailyplan/PlanControlBar';


interface DailyPlanPageProps {
  onOpenEdiImport?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}


export function DailyPlanPage({ onOpenEdiImport, onNotify }: DailyPlanPageProps) {
  const { parts, destinations, trailerTypes, addDestination } = useCatalogStore();
  const {
    date,
    truckCount,
    trailerTypeId,
    orders,
    ediOriginalTodayOrders,
    ediTodayOrders,
    ediUpcomingDays,
    ediDemandByDate,
    plan,
    weeklySourceDay,
    extraTrucksNeeded,
    history,
    future,
    setDate,
    setTruckCount,
    setTrailerTypeId,
    setOrders,
    addOrder,
    removeOrder,
    autoPlan,
    movePallet,
    movePartBlock,
    togglePalletLock,
    loadFromWeekly,
    replanKeepingLocks,
    undo,
    redo,
    savePlan,
    exportPlan,
  } = usePlanStore();

  // El plan semanal cambia también desde aquí (sincronía): sus pedidos por día se vuelven a leer.
  const weeklyPlanVersion = useWeeklyPlanStore((s) => s.plan);
  const linkedDay = boardLinkedDay({ date, plan, weeklySourceDay });
  /** Aviso de una edición del tablero: rechazo (otra ruta) o lo que hizo la sincronía. */
  const report = (r: BoardEditResult) => {
    if (!r.ok) onNotify('error', r.reason);
    else if (r.notice) onNotify('info', r.notice);
  };

  const [gmCodes, setGmCodes] = useState<GmCodeEntry[]>(() => loadGmCodeList());
  const [hasTemplate, setHasTemplate] = useState<boolean>(() => loadGmPlanTemplate() !== null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>(() => loadAuditLog());
  const [showAuditLog, setShowAuditLog] = useState(false);
  // Se incrementa cada vez que cambia el historial de planes guardados para re-leerlo
  const [gmHistoryVersion, setGmHistoryVersion] = useState(0);
  const gmTodayYmd = todayYYYYMMDD();
  const gmTodayIso = formatYmdToIso(gmTodayYmd);
  // Próximos días a planear: lun–jue → mañana; viernes → sábado y lunes
  const upcomingDefs = useMemo(() => upcomingPlanningDays(gmTodayYmd), [gmTodayYmd]);
  // Días que el usuario marca como "no se embarca": su demanda pasa al siguiente
  const [skippedDays, setSkippedDays] = useState<Set<string>>(() => new Set());

  const activeTodayOrders: EdiOrder[] = useMemo(
    () =>
      orders.map((o) => ({
        partCode: o.partCode,
        destinationId: o.destinationId,
        destinationName: destinations.find((d) => d.id === o.destinationId)?.name ?? o.destinationId,
        pieces: o.pieces,
      })),
    [orders, destinations],
  );

  const {
    weeklyToday,
    todaySurplus,
    weeklyOrdersByDay,
    upcomingState,
    blockingDayFor,
    weeklyTarget,
    boardDownload,
    gmCounterState,
  } = useDailyPlanDerived({
    gmHistoryVersion,
    weeklyPlanVersion,
    gmTodayYmd,
    gmTodayIso,
    upcomingDefs,
    ediDemandByDate,
    ediTodayOrders,
    ediUpcomingDays,
    ediOriginalTodayOrders,
    activeTodayOrders,
    date,
    plan,
    skippedDays,
  });

  const handleLoadFromWeekly = async (ymd: string) => {
    const weeklyOrders = weeklyOrdersByDay.get(ymd) ?? [];
    for (const o of weeklyOrders) {
      if (!findDestinationForGm(useCatalogStore.getState().destinations, o.destinationId)) {
        await addDestination(o.destinationName);
      }
    }
    const catalog = useCatalogStore.getState();
    const res = await loadFromWeekly(ymd, catalog.parts, catalog.destinations, catalog.trailerTypes);
    if (res.unplaced > 0) {
      onNotify('info', 'Algunas tarimas no cupieron igual que en el planeador; revísalas');
    }
    if (res.mixedTrailerTypes) {
      onNotify(
        'info',
        `El planeador tiene tipos de remolque distintos; se usó ${res.trailerTypeName} para todos`,
      );
    }
  };

  // Nada cambia solo: el tablero ya no se carga automáticamente desde el planeador. Jarek lo
  // pide con "Tomar del planeador semanal" (o al generar el plan de ese día).


  const handleChangeGmCounters = (date: string, counters: GmInvoiceCounters) => {
    setManualStartCounters(date, counters);
    setGmHistoryVersion((v) => v + 1);
  };

  const handleRedownloadSavedPlan = async (saved: SavedGmPlan) => {
    if (saved.rows.length === 0) {
      onNotify('error', `El plan del ${saved.date} no tiene filas guardadas.`);
      return;
    }
    try {
      const blob = await writeGmDailyPlanRowsToBlob(saved.rows);
      downloadBlob(blob, gmDailyPlanFileName(saved.date));
      onNotify('success', `Plan guardado del ${saved.date} descargado (${saved.rows.length} filas).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al descargar plan guardado.');
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const partsByCode = useMemo(() => new Map(parts.map((p) => [p.code, p])), [parts]);
  const destinationsById = useMemo(
    () => new Map(destinations.map((d) => [d.id, d])),
    [destinations],
  );
  const trailerTypesById = useMemo(
    () => new Map(trailerTypes.map((t) => [t.id, t])),
    [trailerTypes],
  );

  const trailerSummaries = useMemo(() => {
    if (!plan) return [];
    return plan.trailers.map((trailer) => {
      const tType = trailerTypesById.get(trailer.typeId) ?? trailerTypes[0]!;
      return container.useCases.inspectTrailer.summarize({
        trailer,
        trailerType: tType,
        partsByCode,
        destinationsById,
      });
    });
  }, [plan, trailerTypesById, trailerTypes, partsByCode, destinationsById]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !plan) return;

    const targetId = String(over.id);
    const activeData = active.data.current as
      | { type: 'pallet'; palletId: string; sourceContainerId?: string }
      | {
          type: 'block';
          sourceContainerId: string;
          partCode: string;
          destinationId: string;
        }
      | undefined;

    if (!activeData) return;

    if (activeData.type === 'block') {
      report(
        movePartBlock(
          activeData.sourceContainerId as string | 'UNASSIGNED',
          activeData.partCode,
          activeData.destinationId,
          targetId as string | 'UNASSIGNED',
          parts,
          trailerTypes,
        ),
      );
      return;
    }

    report(
      movePallet(
        activeData.palletId,
        targetId as string | 'UNASSIGNED',
        undefined,
        parts,
        trailerTypes,
      ),
    );
  };

  const handleAutoPlan = async () => {
    const r = await autoPlan(parts, destinations, trailerTypes);
    if (!r.ok) onNotify('error', r.reason);
    else onNotify('success', r.notice ?? 'Plan automático calculado.');
  };

  const handleReplan = () => {
    const r = replanKeepingLocks(parts, destinations, trailerTypes);
    if (!r.ok) onNotify('error', r.reason);
    else
      onNotify(
        'info',
        linkedDay
          ? 'Reacomodo con los camiones del planeador semanal.'
          : 'Reacomodo ejecutado respetando tarimas bloqueadas.',
      );
  };

  const handleSavePlan = async () => {
    try {
      await savePlan(parts, trailerTypes);
      onNotify('success', `Plan del ${date} guardado correctamente.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'No se puede guardar un plan inválido.');
    }
  };

  const handleExportExcel = async () => {
    try {
      const blob = await exportPlan(parts, trailerTypes, false);
      downloadBlob(blob, `plan_carga_${date}.xlsx`);
      onNotify('success', 'Plan exportado a Excel.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Corrige los errores antes de exportar.',
      );
    }
  };

  const handleUploadGmCodes = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      await loadXlsx();
      const parsed = parseGmCodeListFile(file.name, buf);
      saveGmCodeList(parsed);
      // Hoja "Etiquetas" (PO, Package STD, peso por tarima) para las etiquetas GM
      const labelSpecs = /\.csv$/i.test(file.name) ? [] : parseGmLabelSpecs(buf);
      if (labelSpecs.length > 0) saveGmLabelSpecs(labelSpecs);
      setGmCodes(parsed);
      setAuditEntries(
        appendAuditLog('GM_CODES_UPLOADED', `Base CS PZ LZMX cargada: ${parsed.length} códigos`, file.name),
      );
      const withPrice = parsed.filter((c) => c.unitPrice !== undefined).length;
      const withWeights = parsed.filter(
        (c) => c.netKgPerPallet !== undefined && c.grossKgPerPallet !== undefined,
      ).length;
      onNotify(
        'success',
        `Base CS PZ LZMX cargada: ${parsed.length} códigos GM · con precio: ${withPrice} · con pesos por pallet: ${withWeights}${labelSpecs.length ? ` · etiquetas: ${labelSpecs.length} partes/destino` : ''}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al leer lista de códigos.');
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadTemplate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      saveGmPlanTemplate(buf);
      setHasTemplate(true);
      setAuditEntries(
        appendAuditLog('TEMPLATE_UPLOADED', `Template Plan del Día cargado: ${file.name}`),
      );
      onNotify('success', `Template "${file.name}" guardado. Se llenará sin alterar su formato.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al leer template.');
    } finally {
      e.target.value = '';
    }
  };

  /** target: 'today' o el YYYYMMDD de un día próximo (sábado, lunes, mañana…) */
  /** De dónde salen los pedidos del plan de "hoy" (planeador, tablero o EDI); lo usan la descarga y las excepciones de empaque. */
  const resolveTodayOrders = () => {
    const boardOwnsToday =
      date === gmTodayIso && activeTodayOrders.length > 0 && weeklySourceDay !== gmTodayIso;
    const useWeeklyToday = weeklyToday !== null && !boardOwnsToday;
    const orders: EdiOrder[] = useWeeklyToday
      ? weeklyToday!.orders
      : date === gmTodayIso && activeTodayOrders.length > 0
        ? activeTodayOrders
        : ediTodayOrders;
    return { boardOwnsToday, useWeeklyToday, orders };
  };

  // Misma lista mientras nada cambie: el panel de excepciones de empaque no debe recalcular en cada render.
  const todayPlanOrders = resolveTodayOrders().orders;
  const packagingDays = useMemo(
    () => [
      { iso: gmTodayIso, label: `Hoy · ${dayName(gmTodayIso)}`, orders: todayPlanOrders },
      ...upcomingState.map((d) => ({ iso: d.iso, label: dayName(d.iso), orders: d.orders })),
    ],
    [gmTodayIso, todayPlanOrders, upcomingState],
  );

  const handleGenerateGmPlan = async (target: 'today' | string) => {
    if (gmCodes.length === 0) {
      onNotify('error', 'Primero carga la base de datos "lista de codigos CS PZ LZMX".');
      return;
    }

    const isToday = target === 'today';
    const upcoming = isToday ? undefined : upcomingState.find((d) => d.ymd === target);
    if (!isToday && !upcoming) {
      onNotify('error', 'Ese día ya no está en los próximos días a planear.');
      return;
    }
    if (upcoming) {
      const blocking = blockingDayFor(upcoming.ymd);
      if (blocking) {
        onNotify(
          'error',
          `Primero genera el plan del ${dayName(blocking.iso)} o márcalo como "no se embarca".`,
        );
        return;
      }
    }
    const targetIso = isToday ? gmTodayIso : upcoming!.iso;
    const targetDay: 'today' | 'tomorrow' = isToday ? 'today' : 'tomorrow';

    // "Hoy": si el planeador tiene camiones para hoy (sin descargar), manda el planeador; si no, el
    // tablero si es de hoy, y si el tablero tiene otro día (p. ej. tomado del planeador), el EDI de hoy.
    // Si el tablero de hoy tiene trabajo propio (no es la copia del planeador), se descarga lo que se ve.
    const resolvedToday = resolveTodayOrders();
    const { boardOwnsToday, orders: todayOrders } = resolvedToday;
    const useWeeklyToday = isToday && resolvedToday.useWeeklyToday;
    const sourceOrders: EdiOrder[] = isToday ? todayOrders : upcoming!.orders;

    if (sourceOrders.length === 0) {
      onNotify(
        'error',
        targetDay === 'tomorrow'
          ? `No hay pedidos ni sobrantes para el ${dayName(targetIso)} en los archivos EDI cargados.`
          : 'No hay pedidos cargados para generar el plan.',
      );
      return;
    }

    if (isToday && weeklyToday && boardOwnsToday) {
      onNotify(
        'info',
        'Se descargó el tablero de hoy. El planeador tiene otros camiones para hoy; usa "Tomar del planeador semanal" si prefieres esos.',
      );
    }
    if (useWeeklyToday) {
      // Al pedir el plan de hoy, el tablero queda con los camiones del planeador (si no los tiene ya).
      if (!(date === gmTodayIso && weeklySourceDay === gmTodayIso)) await handleLoadFromWeekly(gmTodayYmd);
    } else if (targetDay === 'tomorrow' && upcoming!.fromWeekly) {
      await handleLoadFromWeekly(upcoming!.ymd);
    } else if (targetDay === 'tomorrow') {
      const existingIds = new Set(destinations.map((d) => d.id));
      for (const ord of sourceOrders) {
        if (!existingIds.has(ord.destinationId)) {
          await addDestination(ord.destinationName);
          existingIds.add(ord.destinationId);
        }
      }
      setDate(targetIso);
      setOrders(
        sourceOrders.map((o) => ({
          date: targetIso,
          partCode: o.partCode,
          pieces: o.pieces,
          destinationId: o.destinationId,
        })),
      );
      await autoPlan(parts, useCatalogStore.getState().destinations, trailerTypes);
    }

    const { blob, rows, missingCodes, auditEntries } = await generateAndSaveGmPlan({
      iso: targetIso,
      orders: sourceOrders,
      gmCodes,
      parts,
      auditDetails: targetDay === 'tomorrow' ? `Adelanto ${dayName(targetIso)} con sobrantes` : undefined,
    });
    setGmHistoryVersion((v) => v + 1);
    // El planeador semanal registra la descarga (solo informativo: no bloquea ni congela nada).
    const weeklyState = useWeeklyPlanStore.getState();
    if (weeklyState.initialized) weeklyState.refreshDownloads();
    downloadBlob(blob, gmDailyPlanFileName(targetIso));
    setAuditEntries(auditEntries);
    const notice = gmPlanResultNotice(targetIso, rows, missingCodes);
    onNotify(notice.type, notice.text);
    // Si ya existía un plan de un día posterior, sus consecutivos podrían empalmarse.
    // Aquí se conserva la búsqueda en los próximos días (no laterSavedIso) para no cambiar el aviso.
    const laterSaved = upcomingState.find((d) => d.iso > targetIso && d.saved);
    if (laterSaved) {
      onNotify(
        'info',
        `Ojo: el plan del ${dayName(laterSaved.iso)} ya estaba generado. Revisa que sus consecutivos no se empalmen.`,
      );
    }
  };

  return (
    <div className="space-y-5">
      <GmPlanPanel
        gmCodesCount={gmCodes.length}
        ediTodayCount={ediTodayOrders.length}
        hasTemplate={hasTemplate}
        auditCount={auditEntries.length}
        upcomingState={upcomingState}
        todaySurplus={todaySurplus}
        gmCounterState={gmCounterState}
        blockingDayFor={blockingDayFor}
        onUploadGmCodes={handleUploadGmCodes}
        onUploadTemplate={handleUploadTemplate}
        onToggleAuditLog={() => {
          setAuditEntries(loadAuditLog());
          setShowAuditLog((v) => !v);
        }}
        onOpenEdiImport={onOpenEdiImport}
        onChangeCounters={handleChangeGmCounters}
        onRedownload={(plan) => void handleRedownloadSavedPlan(plan)}
        onGenerate={(target) => void handleGenerateGmPlan(target)}
        onToggleSkipped={(ymd, skipped) =>
          setSkippedDays((prev) => {
            const next = new Set(prev);
            if (skipped) next.add(ymd);
            else next.delete(ymd);
            return next;
          })
        }
      />

      <PackagingExceptionsPanel
        days={packagingDays}
        onChanged={() => setGmHistoryVersion((v) => v + 1)}
      />

      {weeklyTarget && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-2.5 shadow-sm">
          <p className="flex items-center gap-2 text-xs text-teal-900">
            <CalendarRange className="h-4 w-4 text-teal-600" />
            {weeklySourceDay === date ? (
              <span>
                <strong>Tomado del planeador semanal</strong>
                {linkedDay && (
                  <span className="ml-1.5 text-teal-800">
                    · Sincronizado: lo que cambies aquí o en el planeador se ve en los dos.
                  </span>
                )}
              </span>
            ) : (
              <span>
                El planeador semanal tiene camiones para el {dayName(weeklyTarget.iso)}.
              </span>
            )}
          </p>
          <button
            type="button"
            onClick={() => void handleLoadFromWeekly(weeklyTarget.ymd)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
          >
            <CalendarRange className="h-3.5 w-3.5" />
            Tomar del planeador semanal ({dayName(weeklyTarget.iso)})
          </button>
        </div>
      )}

      {boardDownload && (
        <div
          data-testid="board-download-status"
          className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-2 text-xs text-sky-900"
        >
          <DownloadBadge status={boardDownload} />
          <span className="text-sky-800/80">Lo descargado es la documentación de este día; puedes seguir moviendo todo.</span>
        </div>
      )}

      <PlanControlBar
        date={date}
        truckCount={truckCount}
        trailerTypeId={trailerTypeId}
        trailerTypes={trailerTypes}
        hasPlan={Boolean(plan)}
        historyLength={history.length}
        futureLength={future.length}
        onDate={setDate}
        onTruckCount={(n) => report(setTruckCount(n))}
        onTrailerType={setTrailerTypeId}
        onAutoPlan={() => void handleAutoPlan()}
        onReplan={handleReplan}
        onUndo={undo}
        onRedo={redo}
        onSave={() => void handleSavePlan()}
        onExport={() => void handleExportExcel()}
      />

      <OrdersEditor
        orders={orders}
        parts={parts}
        destinations={destinations}
        destinationsById={destinationsById}
        onAdd={(o) => report(addOrder({ date, ...o }))}
        onRemove={(idx) => report(removeOrder(idx))}
      />

      {!plan ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">
          Haz clic en <strong>Acomodar en automático</strong> para repartir los pedidos del día
          entre tus {truckCount} camiones.
        </div>
      ) : (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          {extraTrucksNeeded > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Hay {plan.unassigned.length} tarima(s) sin asignar. Se estima que harían falta{' '}
                {extraTrucksNeeded} camión(es) adicional(es).
              </span>
            </div>
          )}

          {/* N trailers lado a lado */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {trailerSummaries.map((summary) => (
              <DroppableTrailerCard
                key={summary.trailer.id}
                trailer={summary.trailer}
                summary={summary}
                onToggleLock={(palletId) => report(togglePalletLock(palletId))}
              />
            ))}
          </div>

          {/* Bandeja Sin asignar */}
          <UnassignedTray
            pallets={plan.unassigned}
            partsByCode={partsByCode}
            destinationsById={destinationsById}
          />
        </DndContext>
      )}

      {showAuditLog && <AuditLogPanel entries={auditEntries} />}
    </div>
  );
}

import { useMemo, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  CalendarPlus,
  Database,
  Download,
  CalendarRange,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  Plus,
  Printer,
  Redo2,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type { Pallet, Trailer } from '@domain/entities';
import {
  appendAuditLog,
  computeUpcomingDayOrders,
  container,
  foldWeekDemand,
  surplusPartsFor,
  weekDemandItems,
  getPreviousSavedGmPlan,
  getSavedGmPlan,
  loadAuditLog,
  loadGmCodeList,
  loadGmPlanTemplate,
  loadWeeklyPlanFor,
  parseGmCodeListFile,
  parseGmLabelSpecs,
  saveGmLabelSpecs,
  resolveStartCounters,
  saveGmCodeList,
  saveGmPlanTemplate,
  setManualStartCounters,
  todayYYYYMMDD,
  resolveGmDestination,
  changedSinceDownload,
  rowsToOrders,
  upcomingPlanningDays,
  weeklyDayToOrders,
  type AuditLogEntry,
  type EdiOrder,
  type GmCodeEntry,
  type GmInvoiceCounters,
  type SavedGmPlan,
  writeGmDailyPlanRowsToBlob,
} from '@infrastructure/index';
import { GmCountersPanel } from '../components/shared/GmCountersPanel';
import { TruckCountInput } from '../components/inputs/TruckCountInput';
import { CapacityBar, PalletsSentBar } from '../components/trailer/CapacityBar';
import { DownloadBadge, type DownloadStatus } from '../components/weekly/DownloadBadge';
import { TrailerView } from '../components/trailer/TrailerView';
import { generateAndSaveGmPlan, gmPlanResultNotice } from '../hooks/generateGmPlan';
import { downloadBlob, gmDailyPlanFileName } from '../hooks/useExcelImport';
import { useCatalogStore } from '../stores/useCatalogStore';
import {
  boardLinkedDay,
  findDestinationForGm,
  usePlanStore,
  type BoardEditResult,
} from '../stores/usePlanStore';
import { useWeeklyPlanStore } from '../stores/useWeeklyPlanStore';

interface DailyPlanPageProps {
  onOpenEdiImport?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

function formatYmdToIso(yyyymmdd: string): string {
  if (yyyymmdd.length !== 8) return yyyymmdd;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

/** "sáb 28" a partir de "YYYY-MM-DD" */
function dayName(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', {
    weekday: 'short',
    day: '2-digit',
  });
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

  const [newOrderPart, setNewOrderPart] = useState(parts[0]?.code ?? '');
  const [newOrderDest, setNewOrderDest] = useState(destinations[0]?.id ?? '');
  const [newOrderPieces, setNewOrderPieces] = useState('1500');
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

  /**
   * Hoy en el planeador semanal: los pedidos de sus camiones. Aunque hoy ya se haya descargado,
   * manda el planeador (se puede seguir moviendo; volver a descargar actualiza los documentos de hoy).
   */
  const weeklyToday = useMemo(() => {
    void gmHistoryVersion;
    void weeklyPlanVersion;
    const weekly = loadWeeklyPlanFor(gmTodayYmd, gmTodayYmd);
    const orders = weekly ? weeklyDayToOrders(weekly, gmTodayYmd) : [];
    if (orders.length === 0) return null;
    return { ymd: gmTodayYmd, iso: gmTodayIso, orders, fromWeekly: true, saved: null };
  }, [gmHistoryVersion, weeklyPlanVersion, gmTodayYmd, gmTodayIso]);

  /**
   * Ronda 6: lo acomodado hoy en el planeador que ya no tiene demanda (el EDI nuevo la bajó o la
   * quitó). Solo aviso: no se quita nada solo.
   */
  const todaySurplus = useMemo(() => {
    void gmHistoryVersion;
    void weeklyPlanVersion;
    const weekly = loadWeeklyPlanFor(gmTodayYmd, gmTodayYmd);
    if (!weekly || Object.keys(ediDemandByDate).length === 0) return [];
    const items = weekDemandItems(foldWeekDemand(ediDemandByDate, weekly.days));
    return surplusPartsFor(weekly, items, gmTodayYmd);
  }, [gmHistoryVersion, weeklyPlanVersion, gmTodayYmd, ediDemandByDate]);

  /** Pedidos de los camiones del planeador semanal, por día (hoy y próximos) que los tenga */
  const weeklyOrdersByDay = useMemo(() => {
    void gmHistoryVersion;
    void weeklyPlanVersion;
    const out = new Map<string, EdiOrder[]>();
    if (weeklyToday) out.set(weeklyToday.ymd, weeklyToday.orders);
    for (const u of upcomingDefs) {
      const weekly = loadWeeklyPlanFor(u.date, gmTodayYmd);
      if (weekly) out.set(u.date, weeklyDayToOrders(weekly, u.date));
    }
    return out;
  }, [gmHistoryVersion, weeklyPlanVersion, upcomingDefs, gmTodayYmd, weeklyToday]);

  /** Pedidos netos (con sobrantes encadenados) para cada día próximo */
  const upcomingState = useMemo(() => {
    void gmHistoryVersion;
    const savedToday = getSavedGmPlan(gmTodayIso);
    // Lo enviado hoy: plan guardado de hoy > camiones de hoy en el planeador > tablero si es de hoy > EDI de hoy
    const sentToday =
      savedToday && savedToday.rows.length > 0
        ? rowsToOrders(savedToday.rows)
        : weeklyToday
          ? weeklyToday.orders
          : date === gmTodayIso
            ? activeTodayOrders
            : ediTodayOrders;
    const upcomingDays = upcomingDefs.map((u) => ({
      date: u.date,
      includes: u.includes,
      orders: ediUpcomingDays.find((e) => e.date === u.date)?.orders ?? [],
    }));
    const sentByDate: Record<string, EdiOrder[] | undefined> = {};
    for (const u of upcomingDefs) {
      const saved = getSavedGmPlan(formatYmdToIso(u.date));
      if (skippedDays.has(u.date)) sentByDate[u.date] = [];
      else if (saved && saved.rows.length > 0) sentByDate[u.date] = rowsToOrders(saved.rows);
    }
    const destinationKey = (name: string) => resolveGmDestination(name).gmCode;

    return upcomingDefs.map((u, idx) => {
      const iso = formatYmdToIso(u.date);
      const weeklyOrders = weeklyOrdersByDay.get(u.date);
      const net = weeklyOrders ?? computeUpcomingDayOrders({
        originalToday: ediOriginalTodayOrders,
        sentToday,
        upcomingDays,
        sentByDate,
        targetDate: u.date,
        destinationKey,
      });
      const saved = getSavedGmPlan(iso);
      return {
        ymd: u.date,
        iso,
        includes: u.includes,
        isLast: idx === upcomingDefs.length - 1,
        orders: net,
        pieces: net.reduce((acc, o) => acc + o.pieces, 0),
        saved: saved && saved.downloads > 0 ? saved : null,
        skipped: skippedDays.has(u.date),
        fromWeekly: weeklyOrders !== undefined,
      };
    });
  }, [
    gmHistoryVersion,
    weeklyToday,
    weeklyOrdersByDay,
    gmTodayIso,
    upcomingDefs,
    ediUpcomingDays,
    ediOriginalTodayOrders,
    ediTodayOrders,
    activeTodayOrders,
    date,
    skippedDays,
  ]);

  /**
   * Un día anterior (en la misma cadena) con demanda, sin generar ni saltar, bloquea a los siguientes.
   * Los días que vienen del planeador semanal ya traen sus camiones: no se bloquean.
   */
  const blockingDayFor = (ymd: string) =>
    upcomingState.some((d) => d.ymd === ymd && d.fromWeekly)
      ? undefined
      : upcomingState.find((d) => d.ymd < ymd && d.orders.length > 0 && !d.saved && !d.skipped);

  /** Días que pueden venir del planeador: hoy (si tiene camiones y no se ha descargado) y los próximos */
  const weeklyCandidates: Array<{ ymd: string; iso: string; fromWeekly: boolean; saved: unknown }> = weeklyToday
    ? [weeklyToday, ...upcomingState]
    : upcomingState;

  /** Día que toma el botón "Tomar del planeador semanal": el del tablero si viene del planeador, si no el primero */
  const weeklyTarget =
    weeklyCandidates.find((d) => d.fromWeekly && d.iso === date) ??
    weeklyCandidates.find((d) => d.fromWeekly && !d.saved) ??
    weeklyCandidates.find((d) => d.fromWeekly);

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

  /**
   * Etiqueta informativa del día del tablero: "Descargado <fecha/hora>" y, si el tablero cambió
   * después, aviso para volver a descargar. Nunca bloquea: el tablero se edita siempre (Ronda 4c).
   */
  const boardDownload = useMemo<DownloadStatus | null>(() => {
    void gmHistoryVersion;
    const saved = getSavedGmPlan(date);
    if (!saved || saved.downloads === 0 || saved.rows.length === 0) return null;
    return {
      downloadedAt: saved.downloadedAt,
      downloads: saved.downloads,
      changed: plan !== null && changedSinceDownload({ orders: rowsToOrders(saved.rows) }, activeTodayOrders),
    };
  }, [gmHistoryVersion, date, plan, activeTodayOrders]);

  const gmCounterState = useMemo(() => {
    void gmHistoryVersion;
    return {
      previous: getPreviousSavedGmPlan(gmTodayIso),
      today: { date: gmTodayIso, ...resolveStartCounters(gmTodayIso), saved: getSavedGmPlan(gmTodayIso) },
      upcoming: upcomingDefs.map((u) => {
        const iso = formatYmdToIso(u.date);
        return { date: iso, ...resolveStartCounters(iso), saved: getSavedGmPlan(iso) };
      }),
    };
  }, [gmHistoryVersion, gmTodayIso, upcomingDefs]);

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

  const handleAddOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const pieces = Number(newOrderPieces);
    const partCode = newOrderPart || parts[0]?.code;
    const destinationId = newOrderDest || destinations[0]?.id;
    if (!partCode || !destinationId || !Number.isFinite(pieces) || pieces <= 0) return;

    report(addOrder({ date, partCode, pieces, destinationId }));
  };

  const handleUploadGmCodes = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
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
    const boardOwnsToday =
      date === gmTodayIso && activeTodayOrders.length > 0 && weeklySourceDay !== gmTodayIso;
    const useWeeklyToday = isToday && weeklyToday !== null && !boardOwnsToday;
    const sourceOrders: EdiOrder[] = isToday
      ? useWeeklyToday
        ? weeklyToday!.orders
        : date === gmTodayIso && activeTodayOrders.length > 0
          ? activeTodayOrders
          : ediTodayOrders
      : upcoming!.orders;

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
      {/* Panel GM: EDI + Lista de Códigos CS PZ LZMX */}
      <div className="no-print rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-indigo-950">
              <FileSpreadsheet className="h-4 w-4 text-indigo-600" />
              Generación automática Plan del Día GM (EDI + CS PZ LZMX)
            </h3>
            <p className="text-xs text-indigo-800/80">
              Base cargada: <strong>{gmCodes.length}</strong> códigos GM · EDI hoy:{' '}
              <strong>{ediTodayOrders.length}</strong>
              {upcomingState.map((d) => (
                <span key={d.ymd}>
                  {' '}
                  · {dayName(d.iso)}: <strong>{d.orders.length}</strong>
                </span>
              ))}
            </p>
            {todaySurplus.length > 0 && (
              <p
                role="status"
                className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900"
              >
                <strong>Sobra hoy</strong> (acomodado sin demanda en el EDI de hoy):{' '}
                {todaySurplus
                  .map((s) => `${s.gmDestination} ${s.partCode}: ${s.pieces.toLocaleString('es-MX')} pzs`)
                  .join(' · ')}
                . No se quitó nada; ajústalo a mano si ya no se envía.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-50">
              <Database className="h-3.5 w-3.5" />
              Cargar lista de códigos (.csv/.xlsx)
              <input
                type="file"
                accept=".csv,.xlsx,.xlsm"
                onChange={handleUploadGmCodes}
                className="hidden"
              />
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50">
              <Upload className="h-3.5 w-3.5" />
              {hasTemplate ? 'Template Plan ✓' : 'Cargar Template (.xlsx)'}
              <input
                type="file"
                accept=".xlsx,.xlsm"
                onChange={handleUploadTemplate}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => {
                setAuditEntries(loadAuditLog());
                setShowAuditLog((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <History className="h-3.5 w-3.5" />
              Bitácora ({auditEntries.length})
            </button>

            {onOpenEdiImport && (
              <button
                type="button"
                onClick={onOpenEdiImport}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50"
              >
                <FileText className="h-3.5 w-3.5" />
                Subir archivos EDI
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-indigo-200/70 pt-3">
          <div className="w-full">
            <GmCountersPanel
              previous={gmCounterState.previous}
              today={gmCounterState.today}
              upcoming={gmCounterState.upcoming}
              onChangeCounters={handleChangeGmCounters}
              onRedownload={(plan) => void handleRedownloadSavedPlan(plan)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleGenerateGmPlan('today')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Download className="h-3.5 w-3.5" />
              Generar Plan del Día (Hoy)
            </button>
            {upcomingState.map((d) => {
              const blocking = blockingDayFor(d.ymd);
              const noDemand = d.orders.length === 0;
              const disabled = Boolean(blocking) || noDemand || d.skipped;
              return (
                <div key={d.ymd} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void handleGenerateGmPlan(d.ymd)}
                    title={
                      blocking
                        ? `Primero genera el ${dayName(blocking.iso)} o márcalo como "no se embarca"`
                        : noDemand
                          ? 'Sin demanda ni sobrantes para ese día'
                          : d.includes.length > 1
                            ? `Incluye demanda de: ${d.includes.map((x) => dayName(formatYmdToIso(x))).join(' + ')}`
                            : undefined
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" />
                    {d.saved ? 'Regenerar' : 'Adelantar'} Plan {dayName(d.iso)}
                    <span className="font-normal text-indigo-600">
                      {noDemand ? '(sin demanda)' : `(${d.pieces.toLocaleString('es-MX')} pzs)`}
                    </span>
                  </button>
                  {!d.isLast && !d.saved && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-indigo-900">
                      <input
                        type="checkbox"
                        checked={d.skipped}
                        onChange={(e) =>
                          setSkippedDays((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(d.ymd);
                            else next.delete(d.ymd);
                            return next;
                          })
                        }
                      />
                      No se embarca (pasa al {dayName(upcomingState[upcomingState.indexOf(d) + 1]!.iso)})
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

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

      {/* Barra superior de control */}
      <div className="no-print flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="plan-date" className="block text-xs font-semibold text-slate-700">
              Fecha
            </label>
            <input
              id="plan-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <TruckCountInput
            value={truckCount}
            onChange={(n) => report(setTruckCount(n))}
          />

          <div>
            <label htmlFor="plan-trailer-type" className="block text-xs font-semibold text-slate-700">
              Tipo de caja
            </label>
            <select
              id="plan-trailer-type"
              value={trailerTypeId}
              onChange={(e) => setTrailerTypeId(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              {trailerTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => void handleAutoPlan()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            Acomodar en automático
          </button>

          <button
            type="button"
            disabled={!plan}
            onClick={() => {
              const r = replanKeepingLocks(parts, destinations, trailerTypes);
              if (!r.ok) onNotify('error', r.reason);
              else
                onNotify(
                  'info',
                  linkedDay
                    ? 'Reacomodo con los camiones del planeador semanal.'
                    : 'Reacomodo ejecutado respetando tarimas bloqueadas.',
                );
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" />
            Reacomodar
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={history.length === 0}
            onClick={undo}
            title="Deshacer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Undo2 className="h-4 w-4" />
            Deshacer
          </button>
          <button
            type="button"
            disabled={future.length === 0}
            onClick={redo}
            title="Rehacer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!plan}
            onClick={() => void handleSavePlan()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-40"
          >
            <Save className="h-4 w-4" />
            Guardar plan
          </button>
          <button
            type="button"
            disabled={!plan}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            Exportar Excel
          </button>
          <button
            type="button"
            disabled={!plan}
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer className="h-4 w-4" />
            Imprimir
          </button>
        </div>
      </div>

      {/* Pedidos del día */}
      <details className="no-print rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-bold text-slate-900">
          Pedidos del día ({orders.length} líneas) — clic para editar o agregar
        </summary>
        <div className="mt-3 space-y-3">
          <form onSubmit={handleAddOrder} className="flex flex-wrap items-end gap-2">
            <select
              value={newOrderPart || parts[0]?.code || ''}
              onChange={(e) => setNewOrderPart(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {parts.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.code} — {p.description}
                </option>
              ))}
            </select>
            <select
              value={newOrderDest || destinations[0]?.id || ''}
              onChange={(e) => setNewOrderDest(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              value={newOrderPieces}
              onChange={(e) => setNewOrderPieces(e.target.value)}
              placeholder="Piezas"
              className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar pedido
            </button>
          </form>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {orders.map((order, idx) => (
              <div
                key={`${order.partCode}-${order.destinationId}-${idx}`}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs"
              >
                <span>
                  <strong>{order.partCode}</strong> · {order.pieces.toLocaleString('es-MX')} pzs →{' '}
                  {destinationsById.get(order.destinationId)?.name ?? order.destinationId}
                </span>
                <button
                  type="button"
                        onClick={() => report(removeOrder(idx))}
                  className="text-slate-400 hover:text-red-600 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </details>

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

      {showAuditLog && (
        <div className="no-print rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <History className="h-4 w-4 text-slate-600" />
              Bitácora de cambios (Base de datos local)
            </h3>
<span className="text-[11px] text-slate-500">
              Últimos 200 · el historial completo (con filtros y restaurar) está en la pestaña Historial
            </span>
          </div>
          {auditEntries.length === 0 ? (
            <p className="py-3 text-xs text-slate-500">Sin movimientos registrados aún.</p>
          ) : (
            <div className="mt-2 max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
              {auditEntries.slice(0, 200).map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                      {entry.action}
                    </span>
                    <span className="font-medium text-slate-800">{entry.summary}</span>
                    {entry.details && <span className="text-slate-500">({entry.details})</span>}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {new Date(entry.timestamp).toLocaleString('es-MX')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DroppableTrailerCard({
  trailer,
  summary,
  onToggleLock,
}: {
  trailer: Trailer;
  summary: ReturnType<typeof container.useCases.inspectTrailer.summarize>;
  onToggleLock: (palletId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: trailer.id });

  // Bloques por número de parte y destino para arrastrar un bloque completo rápido
  const blocks = useMemo(() => {
    const map = new Map<
      string,
      { partCode: string; destinationId: string; destinationName: string; color: string; count: number }
    >();
    for (const item of summary.pallets) {
      const key = `${item.pallet.partCode}::${item.pallet.destinationId}`;
      const curr = map.get(key) ?? {
        partCode: item.pallet.partCode,
        destinationId: item.pallet.destinationId,
        destinationName: item.destinationName,
        color: item.color,
        count: 0,
      };
      curr.count += 1;
      map.set(key, curr);
    }
    return Array.from(map.values());
  }, [summary.pallets]);

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-col gap-3 rounded-2xl border-2 bg-white p-4 shadow-sm transition ${
        isOver
          ? 'border-blue-500 ring-2 ring-blue-200'
          : summary.validation.valid
            ? 'border-slate-200'
            : 'border-red-400 bg-red-50/20'
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-slate-900">{trailer.id}</h3>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
          {trailer.pallets.length} tarimas
        </span>
      </div>

      {trailer.looseLoad ? <PalletsSentBar summary={summary} /> : <CapacityBar summary={summary} />}

      <TrailerView
        summary={summary}
        draggable
        dragContainerId={trailer.id}
        compact
        onToggleLock={onToggleLock}
      />

      {blocks.length > 0 && (
        <div className="no-print space-y-1.5 border-t border-slate-100 pt-2">
          <div className="text-[11px] font-semibold text-slate-500">
            Arrastrar bloque completo:
          </div>
          <div className="flex flex-wrap gap-1.5">
            {blocks.map((b) => (
              <DraggableBlockChip
                key={`${trailer.id}-${b.partCode}-${b.destinationId}`}
                sourceContainerId={trailer.id}
                partCode={b.partCode}
                destinationId={b.destinationId}
                label={`${b.partCode} (${b.count}) · ${b.destinationName}`}
                color={b.color}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DraggableBlockChip({
  sourceContainerId,
  partCode,
  destinationId,
  label,
  color,
}: {
  sourceContainerId: string;
  partCode: string;
  destinationId: string;
  label: string;
  color: string;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `block-${sourceContainerId}-${partCode}-${destinationId}`,
    data: {
      type: 'block',
      sourceContainerId,
      partCode,
      destinationId,
    },
  });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <span
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`inline-flex cursor-grab items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-800 shadow-sm active:cursor-grabbing ${
        isDragging ? 'opacity-50' : ''
      }`}
    >
      <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function UnassignedTray({
  pallets,
  partsByCode,
  destinationsById,
}: {
  pallets: Pallet[];
  partsByCode: Map<string, ReturnType<typeof useCatalogStore.getState>['parts'][number]>;
  destinationsById: Map<string, ReturnType<typeof useCatalogStore.getState>['destinations'][number]>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'UNASSIGNED' });

  return (
    <div
      ref={setNodeRef}
      className={`rounded-2xl border-2 border-dashed p-4 transition ${
        isOver ? 'border-blue-500 bg-blue-50/40' : 'border-slate-300 bg-white'
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-900">
          Sin asignar ({pallets.length} tarimas)
        </h3>
        <span className="text-xs text-slate-500">
          Arrastra tarimas desde aquí hacia cualquier camión (quedarán con 🔒 candado)
        </span>
      </div>

      {pallets.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">Toda la carga del día cabe en los camiones.</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {pallets.map((pallet) => {
            const part = partsByCode.get(pallet.partCode);
            const dest = destinationsById.get(pallet.destinationId);
            return (
              <UnassignedPalletChip
                key={pallet.id}
                pallet={pallet}
                color={part?.color ?? '#64748b'}
                destinationName={dest?.name ?? pallet.destinationId}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function UnassignedPalletChip({
  pallet,
  color,
  destinationName,
}: {
  pallet: Pallet;
  color: string;
  destinationName: string;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: pallet.id,
    data: {
      type: 'pallet',
      palletId: pallet.id,
      sourceContainerId: 'UNASSIGNED',
    },
  });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`flex cursor-grab items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs shadow-sm active:cursor-grabbing ${
        isDragging ? 'opacity-50' : ''
      }`}
    >
      <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: color }} />
      <span className="font-semibold text-slate-900">{pallet.partCode}</span>
      <span className="text-slate-600">{pallet.pieces} pzs</span>
      <span className="text-slate-400">· {destinationName}</span>
      {pallet.locked && <Lock className="h-3 w-3 text-amber-600" />}
    </div>
  );
}

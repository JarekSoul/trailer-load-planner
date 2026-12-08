/**
 * DocumentacionPage
 * Shows one collapsible group per destination, each with 4 template slots:
 * Etiquetas · Documento PL · Documento CI · Documento BOL.
 * The user can add extra destinations and remove non-seeded ones.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FileDown,
  FileSpreadsheet,
  FileText,
  MapPin,
  Plus,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  addDocDestination,
  loadDocDestinations,
  removeDocDestination,
  type DocDestination,
} from '@infrastructure/storage/DocDestinationRepository';
import {
  docProgress,
  getDocDownloads,
  markDocDownloaded,
  type DestDocDownloads,
} from '@infrastructure/storage/DocDownloadsRepository';
import {
  clearAllDocTemplatesForDest,
  clearDocTemplate,
  DOC_TEMPLATE_LABELS,
  DOC_TEMPLATE_TYPES,
  getDocTemplateName,
  hasDocTemplate,
  loadDocTemplate,
  saveDocTemplate,
  type DocTemplateType,
} from '@infrastructure/storage/DocTemplateRepository';
import {
  appendAuditLog,
  recordChange,
  buildPackingLists,
  fillPackingListTemplate,
  loadGmCodeList,
  loadGmPlanHistory,
  docFileName,
  fillTaggedTemplate,
  TAG_GUIDE,
  templateHasTags,
  todayYYYYMMDD,
  csvTemplateHasTags,
  fillCsvTemplate,
  loadGmLabelSpecs,
  loadTrailerInfo,
  saveTrailerInfo,
  type TrailerInfo,
} from '@infrastructure/index';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { downloadBlob, downloadBytes } from '@presentation/hooks/useExcelImport';
import { getDocChecks, setDocCheck, type CheckKey } from '@infrastructure/storage/DocChecksRepository';
import { resolveGmDestination } from '@infrastructure/edi/GmCodeListAdapter';
import { ASN_REQUIRED_DOCS, buildAsn, loadAsnLog, logAsn } from '@infrastructure/edi/AsnBuilder';
import { loadAsnDestinations } from '@infrastructure/edi/AsnDestinations';
import { loadDelfor830 } from '@infrastructure/edi/Delfor830';
import { loadAsnTime, saveAsnTime } from '@infrastructure/storage/AsnTimesRepository';
import { AsnDataPanel } from '@presentation/components/shared/AsnDataPanel';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';

// ─── Types ───────────────────────────────────────────────────────────────────

interface Props {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

// ─── Visual config per document type ─────────────────────────────────────────

interface TypeMeta {
  icon: React.ReactNode;
  badgeBg: string;
  badgeText: string;
  borderColor: string;
}

const TYPE_META: Record<DocTemplateType, TypeMeta> = {
  etiquetas: {
    icon: <Tag className="h-4 w-4" />,
    badgeBg: 'bg-purple-100',
    badgeText: 'text-purple-700',
    borderColor: 'border-purple-200',
  },
  pl: {
    icon: <FileText className="h-4 w-4" />,
    badgeBg: 'bg-blue-100',
    badgeText: 'text-blue-700',
    borderColor: 'border-blue-200',
  },
  ci: {
    icon: <BookOpen className="h-4 w-4" />,
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-700',
    borderColor: 'border-emerald-200',
  },
  bol: {
    icon: <FileDown className="h-4 w-4" />,
    badgeBg: 'bg-orange-100',
    badgeText: 'text-orange-700',
    borderColor: 'border-orange-200',
  },
};

const toIso = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

// ─── Single template slot ─────────────────────────────────────────────────────

interface TemplateSlotProps {
  destinationName: string;
  type: DocTemplateType;
  /** Filas del plan GM guardado del día seleccionado */
  planRows: GmDailyPlanRow[];
  planDate: string;
  catalogPiecesPerPallet: Record<string, number>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  /** Incremented by parent to force re-read from localStorage */
  refreshToken: number;
  /** Envíos (No. de envío) de este destino en el plan seleccionado */
  invoices: string[];
  /** Documentos ya descargados de este destino en la fecha del plan */
  downloads: DestDocDownloads;
  /** Avisa al grupo que se bajó un documento (para actualizar las palomitas) */
  onDownloaded: (type: DocTemplateType, invoiceNo: string) => void;
}

/** Documento ya llenado, listo para bajar */
interface GeneratedFile {
  name: string;
  /** No. de envío (trailer) al que pertenece */
  invoiceNo: string;
  bytes: Uint8Array;
  downloaded: boolean;
  /** Datos que quedaron vacíos en este documento */
  missing: string[];
}

/** Nombre de archivo para un template: el original si existe, con extensión garantizada. */
function templateFileName(destinationName: string, type: DocTemplateType): string {
  const original = getDocTemplateName(destinationName, type);
  const fallback = `${destinationName}_${DOC_TEMPLATE_LABELS[type]}`
    .replace(/\s+/g, '_')
    .toLowerCase();
  const name = original?.trim() || fallback;
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.xlsx`;
}

/** Hora estimada de llegada para las etiquetas (HHMM), guardada por destino */
const SHIP_TIME_KEY = 'tlp_label_ship_time_v1';
function defaultShipTime(destinationName: string): string {
  if (/potos|slp|san luis/i.test(destinationName)) return '1300';
  if (/silao/i.test(destinationName)) return '1100';
  return '1200';
}
function loadShipTime(destinationName: string): string {
  try {
    const all = JSON.parse(window.localStorage.getItem(SHIP_TIME_KEY) ?? '{}') as Record<string, string>;
    return all[destinationName] ?? defaultShipTime(destinationName);
  } catch {
    return defaultShipTime(destinationName);
  }
}
function saveShipTime(destinationName: string, hhmm: string): void {
  try {
    const all = JSON.parse(window.localStorage.getItem(SHIP_TIME_KEY) ?? '{}') as Record<string, string>;
    all[destinationName] = hhmm;
    window.localStorage.setItem(SHIP_TIME_KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento: se queda en memoria */
  }
}
const isCsvName = (n: string | null | undefined) => /\.csv$/i.test(n ?? '');

/**
 * Llena un template para todos los trailers (No. de envío) del plan de un destino.
 *  - Template con etiquetas {…}: se llena con las etiquetas (PL, CI, BOL, Etiquetas).
 *  - PL sin etiquetas: mapeo fijo del PL (N4, N5, fila 20…).
 *  - Otro documento sin etiquetas: copia por trailer sin llenar (con alarma).
 * null = no hay template cargado.
 */
async function generateFilledDocs(args: {
  destinationName: string;
  type: DocTemplateType;
  planRows: GmDailyPlanRow[];
  planDate: string;
  catalogPiecesPerPallet: Record<string, number>;
  shipTime?: string;
  trailerInfo?: Record<string, TrailerInfo>;
}): Promise<{ files: GeneratedFile[]; invoices: string[]; unknownTags: string[]; hasLabelSpecs: boolean } | null> {
  const { destinationName, type, planRows, planDate, catalogPiecesPerPallet } = args;
  const buf = loadDocTemplate(destinationName, type);
  if (!buf) return null;
  const templateName = getDocTemplateName(destinationName, type);
  const isCsv = isCsvName(templateName);
  const tagged = isCsv ? csvTemplateHasTags(buf) : await templateHasTags(buf);
  const rawCopy = !tagged && type !== 'pl';
  const docs = buildPackingLists({
    rows: planRows,
    gmCodes: loadGmCodeList(),
    catalogPiecesPerPallet,
    destination: destinationName,
  });
  const now = new Date();
  // Fecha del embarque = fecha del plan seleccionado (yyyy-mm-dd), a mediodía para no brincar de día
  const [py, pm, pd] = planDate.split('-').map(Number);
  const shipDate = py && pm && pd ? new Date(py, pm - 1, pd, 12) : now;
  const labelSpecs = loadGmLabelSpecs();
  const fillOpts = { shipDate, shipTime: args.shipTime ?? loadShipTime(destinationName), labelSpecs };
  const unknown = new Set<string>();
  const files: GeneratedFile[] = [];
  for (const doc of docs) {
    let bytes: Uint8Array;
    const fileMissing = new Set<string>();
    const docOpts = { ...fillOpts, trailerInfo: args.trailerInfo?.[doc.invoiceNo] ?? loadTrailerInfo(doc.invoiceNo) };
    if (isCsv) {
      const res = fillCsvTemplate(buf, doc, now, docOpts);
      bytes = res.bytes;
      res.unknownTags.forEach((t) => unknown.add(t));
      res.missing.forEach((m) => fileMissing.add(m));
    } else if (rawCopy) {
      bytes = new Uint8Array(buf.slice(0));
      fileMissing.add('el template no tiene etiquetas {…}: salió sin llenar');
    } else if (tagged) {
      const res = await fillTaggedTemplate(buf, doc, now, docOpts);
      bytes = res.bytes;
      res.unknownTags.forEach((t) => unknown.add(t));
      res.missing.forEach((m) => fileMissing.add(m));
    } else {
      bytes = (await fillPackingListTemplate(buf, doc, now)).bytes;
      doc.missingData.forEach((p) => fileMissing.add(`tarimas o pesos de ${p}`));
    }
    files.push({
      name: docFileName(type, doc.invoiceNo, templateName),
      invoiceNo: doc.invoiceNo,
      bytes,
      downloaded: false,
      missing: Array.from(fileMissing),
    });
  }
  return {
    files,
    invoices: docs.map((d) => d.invoiceNo),
    unknownTags: Array.from(unknown),
    hasLabelSpecs: labelSpecs.length > 0,
  };
}

function TemplateSlot({
  destinationName,
  type,
  planRows,
  planDate,
  catalogPiecesPerPallet,
  onNotify,
  refreshToken,
  invoices,
  downloads,
  onDownloaded,
}: TemplateSlotProps) {
  const hasPlan = planRows.length > 0;
  const [busy, setBusy] = useState(false);
  const [generated, setGenerated] = useState<GeneratedFile[]>([]);
  // Si cambia el plan seleccionado, los archivos generados ya no aplican
  useEffect(() => setGenerated([]), [planDate, planRows]);

  const downloadGenerated = useCallback(
    (name: string) => {
      const file = generated.find((f) => f.name === name);
      if (!file) return;
      downloadBytes(file.bytes, file.name);
      setGenerated((prev) => prev.map((f) => (f.name === name ? { ...f, downloaded: true } : f)));
      onDownloaded(type, file.invoiceNo);
    },
    [generated, onDownloaded, type],
  );
  const slotProgress = docProgress(downloads, [type], invoices);
  const meta = TYPE_META[type];
  const label = DOC_TEMPLATE_LABELS[type];

  const [name, setName] = useState<string | null>(null);
  const [has, setHas] = useState(false);
  const [shipTime, setShipTime] = useState(() => loadShipTime(destinationName));

  // BOL: caja / placas / sello por trailer (No. de envío) del plan seleccionado
  const bolInvoices = useMemo(() => {
    if (type !== 'bol' || planRows.length === 0) return [];
    return buildPackingLists({
      rows: planRows,
      gmCodes: loadGmCodeList(),
      catalogPiecesPerPallet,
      destination: destinationName,
    }).map((d) => d.invoiceNo);
  }, [type, planRows, catalogPiecesPerPallet, destinationName]);
  const [trailerInfo, setTrailerInfo] = useState<Record<string, TrailerInfo>>({});
  useEffect(() => {
    setTrailerInfo(Object.fromEntries(bolInvoices.map((inv) => [inv, loadTrailerInfo(inv)])));
  }, [bolInvoices]);
  const updateTrailerInfo = useCallback((invoiceNo: string, patch: TrailerInfo) => {
    setTrailerInfo((prev) => ({ ...prev, [invoiceNo]: { ...prev[invoiceNo], ...patch } }));
  }, []);
  // Se guarda fuera del updater (sin efectos dentro de setState)
  useEffect(() => {
    for (const [inv, info] of Object.entries(trailerInfo)) saveTrailerInfo(inv, info);
  }, [trailerInfo]);
  const fileRef = useRef<HTMLInputElement>(null);

  // Re-read from localStorage whenever refreshToken changes (e.g. parent re-mounts)
  useEffect(() => {
    setHas(hasDocTemplate(destinationName, type));
    setName(getDocTemplateName(destinationName, type));
  }, [destinationName, type, refreshToken]);

  const handleFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const buf = ev.target?.result;
        if (!(buf instanceof ArrayBuffer)) return;
        saveDocTemplate(destinationName, type, buf, file.name);
        setHas(true);
        setName(file.name);
        recordChange({
          origin: 'documentos',
          action: 'TEMPLATE_UPLOADED',
          summary: `Template ${label} [${destinationName}] cargado`,
          details: file.name,
        });
        onNotify('success', `Template "${label}" para ${destinationName} guardado.`);
      };
      reader.readAsArrayBuffer(file);
      e.target.value = '';
    },
    [destinationName, type, label, onNotify],
  );

  const handleRemove = useCallback(() => {
    clearDocTemplate(destinationName, type);
    setHas(false);
    setName(null);
    onNotify('info', `Template "${label}" de ${destinationName} eliminado.`);
  }, [destinationName, type, label, onNotify]);

  /** Descarga individual: el template tal cual se subió, sin comprimir. */
  const handleDownload = useCallback(() => {
    const buf = loadDocTemplate(destinationName, type);
    if (!buf) return;
    downloadBytes(buf, templateFileName(destinationName, type));
  }, [destinationName, type]);

  /** Genera un documento por No. de envío (trailer); ver generateFilledDocs. */
  const generateDocs = useCallback(async () => {
    const res = await generateFilledDocs({
      destinationName,
      type,
      planRows,
      planDate,
      catalogPiecesPerPallet,
      shipTime,
      trailerInfo,
    });
    if (!res) return;
    if (res.files.length === 0) {
      onNotify('info', `El plan del ${planDate} no trae embarques para ${destinationName}.`);
      return;
    }
    if (type === 'etiquetas' && !res.hasLabelSpecs) {
      onNotify(
        'info',
        'No hay hoja "Etiquetas" cargada: vuelve a subir la Lista de códigos en Plan del día para traer PO, Package STD y pesos.',
      );
    }
    const files = res.files;
    // El navegador solo deja bajar un archivo por clic: con un documento se baja directo;
    // con varios se muestra la lista y cada uno tiene su botón.
    if (files.length === 1 && files[0]) {
      downloadBytes(files[0].bytes, files[0].name);
      files[0].downloaded = true;
      onDownloaded(type, files[0].invoiceNo);
    }
    setGenerated(files);
    const invoices = res.invoices.join(', ');
    appendAuditLog('DOCS_GENERATED', `${label} [${destinationName}] plan ${planDate}`, invoices);
    const withMissing = files.filter((f) => f.missing.length > 0);
    const head =
      files.length > 1
        ? `${files.length} ${label} listos (${invoices}): bájalos con sus botones en la tarjeta.`
        : `${label} generado: ${invoices}.`;
    const extra = res.unknownTags.length ? ` Etiquetas que no reconocí: ${res.unknownTags.join(' ')}.` : '';
    if (withMissing.length > 0) {
      onNotify(
        'error',
        `${head} ⚠️ ${withMissing.length === 1 ? '1 documento quedó' : `${withMissing.length} documentos quedaron`} con datos faltantes: revisa la alarma en la tarjeta.${extra}`,
      );
    } else if (extra) onNotify('error', `${head}${extra}`);
    else onNotify('success', head);
  }, [destinationName, type, label, planRows, planDate, catalogPiecesPerPallet, shipTime, trailerInfo, onNotify, onDownloaded]);

  const handleGenerate = useCallback(async () => {
    setBusy(true);
    try {
      await generateDocs();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : `Error al generar ${label}.`);
    } finally {
      setBusy(false);
    }
  }, [generateDocs, label, onNotify]);

  return (
    <div className={`rounded-lg border ${meta.borderColor} bg-white p-3`}>
      {/* Type badge + label */}
      <div className="mb-2 flex items-center gap-2">
        <span
          className={`inline-flex items-center gap-1 rounded-full ${meta.badgeBg} ${meta.badgeText} px-2 py-0.5 text-xs font-semibold`}
        >
          {meta.icon}
          {label}
        </span>
        {slotProgress.total > 0 && slotProgress.done === slotProgress.total && (
          <span
            className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700"
            title="Ya descargaste este documento (puedes bajarlo otra vez cuando quieras)"
          >
            ✓ Descargado
          </span>
        )}
        {slotProgress.total > 1 && slotProgress.done > 0 && slotProgress.done < slotProgress.total && (
          <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
            {slotProgress.done}/{slotProgress.total} descargados
          </span>
        )}
      </div>

      {/* File status */}
      {has ? (
        <div className="mb-2 flex items-center justify-between gap-1 rounded bg-slate-50 px-2 py-1.5 text-xs">
          <span className="truncate font-medium text-slate-700">{name ?? 'Guardado'}</span>
          <div className="flex flex-shrink-0 items-center gap-0.5">
            <button
              type="button"
              title="Descargar template"
              onClick={handleDownload}
              className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
            >
              <FileDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Eliminar template"
              onClick={handleRemove}
              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-500"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="mb-2 flex items-center gap-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-400">
          <FileSpreadsheet className="h-3.5 w-3.5 flex-shrink-0" />
          Sin template
        </div>
      )}

      {type === 'etiquetas' && (
        <label className="mb-2 flex items-center gap-1.5 text-[11px] text-slate-600">
          Hora estimada
          <input
            type="time"
            value={`${shipTime.slice(0, 2)}:${shipTime.slice(2, 4)}`}
            onChange={(e) => {
              const v = e.target.value.replace(':', '');
              if (!/^\d{4}$/.test(v)) return;
              setShipTime(v);
              saveShipTime(destinationName, v);
            }}
            className="rounded border border-slate-300 px-1 py-0.5 text-[11px]"
          />
        </label>
      )}

      {type === 'bol' && bolInvoices.length > 0 && (
        <div className="mb-2 space-y-1 rounded border border-slate-200 bg-slate-50 p-2">
          <p className="text-[11px] font-semibold text-slate-600">Datos del trailer</p>
          {bolInvoices.map((inv) => {
            const info = trailerInfo[inv] ?? {};
            const field = (key: keyof TrailerInfo, placeholder: string) => (
              <input
                type="text"
                aria-label={`${placeholder} ${inv}`}
                placeholder={placeholder}
                value={info[key] ?? ''}
                onChange={(e) => updateTrailerInfo(inv, { [key]: e.target.value.toUpperCase() })}
                className={`w-full min-w-0 rounded border px-1 py-0.5 text-[11px] ${
                  info[key]?.trim() ? 'border-slate-300' : 'border-amber-300 bg-amber-50'
                }`}
              />
            );
            return (
              <div key={inv} className="grid grid-cols-[auto_1fr_1fr_1fr] items-center gap-1">
                <span className="pr-1 text-[11px] font-medium text-slate-700">{inv}</span>
                {field('trailerNo', 'Caja')}
                {field('plateNo', 'Placas')}
                {field('sealNo', 'Sello')}
              </div>
            );
          })}
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className={`inline-flex items-center gap-1 rounded ${meta.badgeBg} ${meta.badgeText} px-2 py-1 text-xs font-medium hover:opacity-80`}
        >
          <Upload className="h-3 w-3" />
          {has ? 'Reemplazar' : 'Cargar'}
        </button>
        <button
          type="button"
          onClick={handleGenerate}
          disabled={!has || !hasPlan || busy}
          title={
            !has
              ? 'Sube un template primero'
              : !hasPlan
                ? 'Descarga (guarda) el plan del día primero'
                : `Generar un ${label} por trailer (plan del ${planDate})`
          }
          className="inline-flex items-center gap-1 rounded bg-slate-700 px-2 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <FileDown className="h-3 w-3" />
          {busy ? 'Generando…' : 'Generar'}
        </button>
      </div>

      {generated.some((f) => f.missing.length > 0) && (
        <div role="alert" className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
          <p className="mb-1 flex items-center gap-1 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-amber-600" />
            Datos faltantes (se descargó igual; quedaron vacíos):
          </p>
          <ul className="space-y-0.5">
            {generated
              .filter((f) => f.missing.length > 0)
              .map((f) => (
                <li key={f.name}>
                  <span className="font-semibold">{f.name}:</span> {f.missing.join(' · ')}
                </li>
              ))}
          </ul>
        </div>
      )}

      {generated.length > 1 && (
        <div className="mt-2 space-y-1 rounded border border-slate-200 bg-slate-50 p-2">
          <p className="text-[11px] font-semibold text-slate-600">
            {generated.length} documentos (uno por trailer):
          </p>
          {generated.map((f) => (
            <button
              key={f.name}
              type="button"
              onClick={() => downloadGenerated(f.name)}
              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs font-medium ${
                f.downloaded || downloads[type]?.[f.invoiceNo]
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-white text-slate-700 hover:bg-blue-50'
              }`}
            >
              <span className="truncate">{f.name}</span>
              <span className="flex flex-shrink-0 items-center gap-1 text-[10px]">
                {f.downloaded || downloads[type]?.[f.invoiceNo] ? '✓ Bajado' : 'Descargar'}
                <FileDown className="h-3.5 w-3.5" />
              </span>
            </button>
          ))}
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xlsm,.xls,.csv"
        className="hidden"
        onChange={handleFile}
      />
    </div>
  );
}

// ─── Destination group (collapsible) ─────────────────────────────────────────

interface DestGroupProps {
  dest: DocDestination;
  planRows: GmDailyPlanRow[];
  planDate: string;
  catalogPiecesPerPallet: Record<string, number>;
  onRemove: (id: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  defaultOpen?: boolean;
}

function DestGroup({
  dest,
  planRows,
  planDate,
  catalogPiecesPerPallet,
  onRemove,
  onNotify,
  defaultOpen = false,
}: DestGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [refreshToken, setRefreshToken] = useState(0);
  const [zipping, setZipping] = useState(false);
  const [dlTick, setDlTick] = useState(0);
  const [checkTick, setCheckTick] = useState(0);
  const [asnTimes, setAsnTimes] = useState<Record<string, string>>({});

  // Envíos de este destino en el plan seleccionado: si hay, el destino está activo ese día
  const invoices = useMemo(
    () =>
      buildPackingLists({
        rows: planRows,
        gmCodes: loadGmCodeList(),
        catalogPiecesPerPallet,
        destination: dest.name,
      }).map((d) => d.invoiceNo),
    [planRows, catalogPiecesPerPallet, dest.name],
  );
  const active = invoices.length > 0;
  const downloads = useMemo(
    () => getDocDownloads(planDate, dest.name),
    // dlTick fuerza a releer lo guardado después de cada descarga
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [planDate, dest.name, dlTick],
  );
  const checks = useMemo(
    () => getDocChecks(planDate, dest.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [planDate, dest.name, checkTick],
  );
  const isUS = resolveGmDestination(dest.name).country === 'US';
  const checkCols: { key: CheckKey; label: string }[] = [
    { key: 'eas', label: 'EAS' },
    { key: 'asn', label: 'ASN' },
    ...(isUS ? [{ key: 'prisma' as CheckKey, label: 'Prisma' }] : []),
  ];
  const handleDownloaded = useCallback(
    (type: DocTemplateType, invoiceNo: string) => {
      markDocDownloaded(planDate, dest.name, type, invoiceNo);
      setDlTick((n) => n + 1);
    },
    [planDate, dest.name],
  );

  const handleAsn = useCallback(
    (invoiceNo: string) => {
      // Siempre con lo último: plan actual, datos del trailer (caja y sello) y 830 guardado
      const doc = buildPackingLists({
        rows: planRows,
        gmCodes: loadGmCodeList(),
        catalogPiecesPerPallet,
        destination: dest.name,
      }).find((d) => d.invoiceNo === invoiceNo);
      if (!doc) {
        onNotify('error', `No encontré el envío ${invoiceNo} en el plan.`);
        return;
      }
      const res = buildAsn({
        doc,
        planDate,
        // Hora REAL de salida capturada para este envío (no la estimada de los documentos)
        shipTime: loadAsnTime(invoiceNo),
        destinations: loadAsnDestinations(),
        entries830: loadDelfor830(),
        labelSpecs: loadGmLabelSpecs(),
        trailerInfo: loadTrailerInfo(invoiceNo),
        log: loadAsnLog(),
      });
      downloadBytes(new TextEncoder().encode(res.csv), `${invoiceNo}.csv`);
      logAsn(doc, planDate);
      setDocCheck(planDate, dest.name, invoiceNo, 'asn', true);
      setCheckTick((n) => n + 1);
      if (res.missing.length > 0) onNotify('info', `ASN ${invoiceNo} descargado, pero falta: ${res.missing.join(' · ')}`);
      else onNotify('success', `ASN ${invoiceNo} descargado.`);
    },
    [planRows, catalogPiecesPerPallet, dest.name, planDate, onNotify],
  );

  // Count how many templates are loaded for this destination
  const loadedCount = DOC_TEMPLATE_TYPES.filter((t) =>
    hasDocTemplate(dest.name, t),
  ).length;

  const loadedTypes = DOC_TEMPLATE_TYPES.filter((t) => hasDocTemplate(dest.name, t));
  const progress = docProgress(downloads, loadedTypes, invoices);

  const handleRemoveDest = () => {
    clearAllDocTemplatesForDest(dest.name);
    onRemove(dest.id);
  };

  /** Descarga los templates del destino juntos en un solo .zip (único caso que se comprime). */
  const handleDownloadZip = useCallback(async () => {
    const available = DOC_TEMPLATE_TYPES.filter((t) => hasDocTemplate(dest.name, t));
    if (available.length === 0) {
      onNotify('error', `Sin templates cargados para ${dest.name}.`);
      return;
    }
    setZipping(true);
    try {
      const zip = new JSZip();
      const safeName = dest.name.replace(/[^a-z0-9]/gi, '_');

      // Sin plan guardado: se bajan los templates tal cual (como antes)
      if (planRows.length === 0) {
        const usedNames = new Set<string>();
        for (const type of available) {
          const buf = loadDocTemplate(dest.name, type);
          if (!buf) continue;
          let fileName = templateFileName(dest.name, type);
          if (usedNames.has(fileName.toLowerCase())) {
            fileName = `${DOC_TEMPLATE_LABELS[type].replace(/\s+/g, '_')}_${fileName}`;
          }
          usedNames.add(fileName.toLowerCase());
          zip.file(fileName, buf);
        }
        const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
        downloadBlob(blob, `templates_${safeName}.zip`);
        onNotify('info', `No hay plan guardado: el ZIP trae los ${available.length} template(s) vacíos de "${dest.name}".`);
        return;
      }

      // Con plan: todos los documentos llenos, uno por trailer y por tipo
      const missingLines: string[] = [];
      const zipInvoices = new Set<string>();
      let count = 0;
      const zipped: Array<[DocTemplateType, string]> = [];
      for (const type of available) {
        const res = await generateFilledDocs({
          destinationName: dest.name,
          type,
          planRows,
          planDate,
          catalogPiecesPerPallet,
        });
        if (!res) continue;
        res.invoices.forEach((i) => zipInvoices.add(i));
        for (const f of res.files) {
          zip.file(f.name, f.bytes);
          zipped.push([type, f.invoiceNo]);
          count++;
          if (f.missing.length) missingLines.push(`${f.name}: ${f.missing.join(' · ')}`);
        }
        if (res.unknownTags.length) {
          missingLines.push(`${DOC_TEMPLATE_LABELS[type]}: etiquetas que no reconocí ${res.unknownTags.join(' ')}`);
        }
      }
      if (count === 0) {
        onNotify('info', `El plan del ${planDate} no trae embarques para ${dest.name}.`);
        return;
      }
      if (missingLines.length) {
        zip.file(
          'DATOS_FALTANTES.txt',
          `Datos faltantes (los documentos se generaron igual; estos campos quedaron vacíos)\r\n\r\n${missingLines.join('\r\n')}\r\n`,
        );
      }
      const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
      downloadBlob(blob, `documentos_${safeName}_${planDate}.zip`);
      for (const [type, inv] of zipped) markDocDownloaded(planDate, dest.name, type, inv);
      setDlTick((n) => n + 1);
      appendAuditLog('DOCS_GENERATED', `ZIP [${dest.name}] plan ${planDate}`, Array.from(zipInvoices).join(', '));
      const head = `ZIP de ${dest.name} con ${count} documento(s) llenos (${Array.from(zipInvoices).join(', ')}).`;
      if (missingLines.length) {
        onNotify(
          'error',
          `${head} ⚠️ Datos faltantes: ${missingLines.slice(0, 4).join(' | ')}${missingLines.length > 4 ? ` | y ${missingLines.length - 4} más` : ''}. Detalle en DATOS_FALTANTES.txt dentro del ZIP.`,
        );
      } else onNotify('success', head);
    } catch (err) {
      onNotify('error', err instanceof Error ? `Error al crear el ZIP: ${err.message}` : 'Error al crear el ZIP.');
    } finally {
      setZipping(false);
    }
  }, [dest.name, planRows, planDate, catalogPiecesPerPallet, onNotify]);

  return (
    <div
      data-testid={`dest-${dest.name}`}
      data-active={active ? 'true' : 'false'}
      className={`rounded-xl border bg-white shadow-sm transition ${
        active
          ? 'border-emerald-400 bg-emerald-50/40 ring-2 ring-emerald-200'
          : planRows.length > 0
            ? 'border-slate-200 opacity-60'
            : 'border-slate-200'
      }`}
    >
      {/* Header row */}
      <div
        className="flex cursor-pointer items-center gap-3 px-4 py-3 select-none"
        onClick={() => {
          setOpen((v) => !v);
          setRefreshToken((n) => n + 1);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            setOpen((v) => !v);
            setRefreshToken((n) => n + 1);
          }
        }}
      >
        <span className="text-slate-400">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </span>

        <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
          <MapPin className="h-4 w-4" />
        </div>

        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
            <span className="truncate">{dest.name}</span>
            {active && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-white"
                title={`Tiene envíos en el plan del ${planDate}: ${invoices.join(', ')}`}
              >
                ● Activo · {invoices.length} {invoices.length === 1 ? 'envío' : 'envíos'}
              </span>
            )}
            {progress.total > 0 && progress.done === progress.total && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                <Check className="h-3 w-3" />
                ✓ Documentos descargados
              </span>
            )}
            {progress.total > 0 && progress.done > 0 && progress.done < progress.total && (
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                {progress.done} / {progress.total} documentos descargados
              </span>
            )}
          </p>
          <p className="text-xs text-slate-400">
            {loadedCount} / {DOC_TEMPLATE_TYPES.length} templates cargados
          </p>
        </div>

        {/* Progress pip row */}
        <div className="flex gap-1">
          {DOC_TEMPLATE_TYPES.map((t) => {
            const filled = hasDocTemplate(dest.name, t);
            const m = TYPE_META[t];
            return (
              <span
                key={t}
                title={DOC_TEMPLATE_LABELS[t]}
                className={`h-2.5 w-2.5 rounded-full ${filled ? m.badgeBg.replace('bg-', 'bg-') : 'bg-slate-200'}`}
              />
            );
          })}
        </div>

        {/* Download ZIP button */}
        <button
          type="button"
          title={
            loadedCount === 0
              ? 'Sin templates — carga al menos uno primero'
              : planRows.length
                ? `Todos los documentos llenos (uno por trailer) del plan del ${planDate} en un .zip`
                : 'Sin plan guardado: baja los templates vacíos en un .zip'
          }
          disabled={loadedCount === 0 || zipping}
          onClick={(e) => {
            e.stopPropagation();
            void handleDownloadZip();
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Archive className="h-3.5 w-3.5" />
          {zipping ? 'Generando…' : planRows.length ? 'Todos llenos (.zip)' : 'Templates (.zip)'}
        </button>

        {/* Remove button (only user-added or if explicitly allowed) */}
        {!dest.seeded && (
          <button
            type="button"
            title="Eliminar destino"
            onClick={(e) => {
              e.stopPropagation();
              handleRemoveDest();
            }}
            className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-500"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Collapsible body */}
      {open && (
        <div className="border-t border-slate-100 px-4 pb-4 pt-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {DOC_TEMPLATE_TYPES.map((t) => (
              <TemplateSlot
                key={t}
                destinationName={dest.name}
                type={t}
                planRows={planRows}
                planDate={planDate}
                catalogPiecesPerPallet={catalogPiecesPerPallet}
                onNotify={onNotify}
                refreshToken={refreshToken}
                invoices={invoices}
                downloads={downloads}
                onDownloaded={handleDownloaded}
              />
            ))}
          </div>
          {invoices.length > 0 && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3" data-testid={`checks-${dest.name}`}>
              <div className="mb-2 text-xs font-semibold text-slate-600">Seguimiento por envío</div>
              <div className="space-y-1">
                {invoices.map((inv) => (
                  <div key={inv} className="flex flex-wrap items-center gap-4 text-xs" data-testid={`checks-row-${inv}`}>
                    <span className="w-28 font-mono text-slate-700">{inv}</span>
                    {checkCols.map((c) => (
                      <label key={c.key} className="flex cursor-pointer items-center gap-1.5 text-slate-600">
                        <input
                          type="checkbox"
                          aria-label={`${c.label} ${inv}`}
                          checked={!!checks[inv]?.[c.key]}
                          onChange={(e) => {
                            setDocCheck(planDate, dest.name, inv, c.key, e.target.checked);
                            setCheckTick((n) => n + 1);
                          }}
                          className="h-4 w-4 cursor-pointer rounded border-slate-300"
                        />
                        {c.label}
                      </label>
                    ))}
                    {(() => {
                      const docsReady = ASN_REQUIRED_DOCS.every((t) => !!downloads[t]?.[inv]);
                      const time = asnTimes[inv] ?? loadAsnTime(inv);
                      const ready = docsReady && !!time;
                      return (
                        <>
                        <label className="ml-auto flex items-center gap-1.5 text-slate-600">
                          Hora de salida
                          <input
                            type="time"
                            aria-label={`Hora de salida ASN ${inv}`}
                            value={time}
                            onChange={(e) => {
                              saveAsnTime(inv, e.target.value);
                              setAsnTimes((t) => ({ ...t, [inv]: e.target.value }));
                            }}
                            className="rounded border border-slate-300 px-1.5 py-0.5"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!ready}
                          onClick={() => handleAsn(inv)}
                          aria-label={`Descargar ASN ${inv}`}
                          title={
                            ready
                              ? 'Descarga el ASN con lo último generado (caja, sello, plan y 830)'
                              : docsReady
                                ? 'Captura la hora real de salida'
                                : 'Primero descarga Etiquetas, PL, CI y BOL de este envío'
                          }
                          className="flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 enabled:hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <FileDown className="h-3.5 w-3.5" /> ASN
                        </button>
                        </>
                      );
                    })()}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Add destination modal / inline form ─────────────────────────────────────

interface AddDestFormProps {
  onAdd: (name: string) => void;
  onCancel: () => void;
}

function AddDestForm({ onAdd, onCancel }: AddDestFormProps) {
  const [value, setValue] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed) onAdd(trimmed);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3"
    >
      <MapPin className="h-4 w-4 flex-shrink-0 text-blue-500" />
      <input
        autoFocus
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Nombre del destino (ej. GM FORT WAYNE)"
        className="min-w-0 flex-1 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-400"
      />
      <button
        type="submit"
        disabled={!value.trim()}
        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
      >
        <Plus className="h-4 w-4" />
        Agregar
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg p-1.5 text-slate-400 hover:bg-blue-100 hover:text-slate-600"
      >
        <X className="h-4 w-4" />
      </button>
    </form>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export function DocumentacionPage({ onNotify }: Props) {
  const parts = useCatalogStore((s) => s.parts);
  const history = useMemo(() => loadGmPlanHistory(), []);
  /** Planes GM descargados (= guardados), más reciente primero */
  const savedDates = useMemo(
    () =>
      Object.values(history)
        .filter((p) => p.downloads > 0 && p.rows.length > 0)
        .map((p) => p.date)
        .sort()
        .reverse(),
    [history],
  );
  const todayIso = toIso(todayYYYYMMDD());
  const [planDate, setPlanDate] = useState<string>(() =>
    savedDates.includes(todayIso) ? todayIso : (savedDates[0] ?? todayIso),
  );
  const planRows = useMemo(() => history[planDate]?.rows ?? [], [history, planDate]);
  const hasPlan = planRows.length > 0;
  const catalogPiecesPerPallet = useMemo(
    () =>
      Object.fromEntries(
        parts
          .filter((p) => p.fillRule.palletsPerFullTrailer > 0)
          .map((p) => [p.code, p.fillRule.piecesPerFullTrailer / p.fillRule.palletsPerFullTrailer]),
      ),
    [parts],
  );

  const [destinations, setDestinations] = useState<DocDestination[]>(() =>
    loadDocDestinations(),
  );
  const [showAddForm, setShowAddForm] = useState(false);

  // Keep destinations fresh if something updates localStorage externally
  useEffect(() => {
    setDestinations(loadDocDestinations());
  }, []);

  const handleAdd = useCallback(
    (name: string) => {
      // Prevent exact duplicates (case-insensitive)
      const exists = destinations.some(
        (d) => d.name.trim().toLowerCase() === name.trim().toLowerCase(),
      );
      if (exists) {
        onNotify('error', `Ya existe un destino con el nombre "${name}".`);
        return;
      }
      const updated = addDocDestination(name);
      setDestinations(updated);
      setShowAddForm(false);
      onNotify('success', `Destino "${name}" agregado.`);
    },
    [destinations, onNotify],
  );

  const handleRemove = useCallback(
    (id: string) => {
      const dest = destinations.find((d) => d.id === id);
      const updated = removeDocDestination(id);
      setDestinations(updated);
      if (dest) onNotify('info', `Destino "${dest.name}" eliminado.`);
    },
    [destinations, onNotify],
  );

  return (
    <div className="space-y-5">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Documentación</h2>
          <p className="mt-1 text-sm text-slate-500">
            Un grupo de 4 templates (Etiquetas · PL · CI · BOL) por destino. Escribe etiquetas
            como {'{no. de envio}'} o {'{no. de parte}'} en las celdas del template y "Generar"
            sale lleno, un documento por trailer.
          </p>
          <details className="mt-2 text-xs text-slate-600">
            <summary className="cursor-pointer font-semibold text-blue-700">
              Ver etiquetas disponibles
            </summary>
            <table className="mt-2 rounded border border-slate-200 bg-white">
              <tbody>
                {TAG_GUIDE.map((g) => (
                  <tr key={g.tag} className="border-b border-slate-100 last:border-0">
                    <td className="px-2 py-1 font-mono text-slate-800">{g.tag}</td>
                    <td className="px-2 py-1">{g.meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-slate-500">
              La fila con etiquetas de parte se repite por cada número de parte del trailer. Una
              etiqueta de parte fuera de esa fila da el total.
            </p>
          </details>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
        >
          <Plus className="h-4 w-4" />
          Agregar destino
        </button>
      </div>

      {/* Plan status banner */}
      {savedDates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
          <label htmlFor="doc-plan-date" className="font-medium text-slate-700">
            Plan para generar documentos:
          </label>
          <select
            id="doc-plan-date"
            value={planDate}
            onChange={(e) => setPlanDate(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 text-sm"
          >
            {savedDates.map((d) => (
              <option key={d} value={d}>
                {d}
                {d === todayIso ? ' (hoy)' : ''}
              </option>
            ))}
          </select>
          {hasPlan && (
            <span className="text-xs text-slate-500">
              {new Set(planRows.map((r) => r.invoiceNo).filter(Boolean)).size} envío(s) · el PL sale
              uno por trailer
            </span>
          )}
        </div>
      )}
      {!hasPlan && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
          ⚠️ Sin plan guardado para generar — ve a <strong>Plan del día</strong> y descarga el
          plan GM antes de usar los botones "Generar".
        </div>
      )}

      <AsnDataPanel onNotify={onNotify} />

      {/* Add destination inline form */}
      {showAddForm && (
        <AddDestForm onAdd={handleAdd} onCancel={() => setShowAddForm(false)} />
      )}

      {/* Destination groups */}
      <div className="space-y-3">
        {destinations.map((dest, idx) => (
          <DestGroup
            key={dest.id}
            dest={dest}
            planRows={planRows}
            planDate={planDate}
            catalogPiecesPerPallet={catalogPiecesPerPallet}
            onRemove={handleRemove}
            onNotify={onNotify}
            defaultOpen={idx === 0}
          />
        ))}
      </div>

      {destinations.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-sm text-slate-400">
          Sin destinos. Agrega uno con el botón de arriba.
        </div>
      )}
    </div>
  );
}

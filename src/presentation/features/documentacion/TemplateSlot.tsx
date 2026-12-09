import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileDown, FileSpreadsheet, Trash2, Upload } from 'lucide-react';
import { docProgress, type DestDocDownloads } from '@infrastructure/storage/DocDownloadsRepository';
import { clearDocTemplate, DOC_TEMPLATE_LABELS, getDocTemplateName, hasDocTemplate, loadDocTemplate, saveDocTemplate, type DocTemplateType } from '@infrastructure/storage/DocTemplateRepository';
import { buildPackingLists } from '@domain/shipping/PackingList';
import { type TrailerInfo } from '@domain/shipping/TrailerInfo';
import { appendAuditLog, recordChange, loadGmCodeList, loadTrailerInfo, saveTrailerInfo } from '@infrastructure/index';
import type { GmDailyPlanRow } from '@domain/shipping/GmDailyPlanRow';
import { downloadBytes } from '@presentation/hooks/useExcelImport';
import { TYPE_META } from '@presentation/features/documentacion/docMeta';
import { GeneratedFile, templateFileName, loadShipTime, saveShipTime, generateFilledDocs } from '@presentation/features/documentacion/generateFilledDocs';

// ─── Single template slot ─────────────────────────────────────────────────────

export interface TemplateSlotProps {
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
export function TemplateSlot({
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

import { useCallback, useMemo, useState } from 'react';
import { Archive, Check, ChevronDown, ChevronRight, FileDown, MapPin, Trash2 } from 'lucide-react';
import { type DocDestination } from '@presentation/gateway';
import { docProgress, getDocDownloads, markDocDownloaded } from '@presentation/gateway';
import { clearAllDocTemplatesForDest, DOC_TEMPLATE_LABELS, DOC_TEMPLATE_TYPES, hasDocTemplate, loadDocTemplate, type DocTemplateType } from '@presentation/gateway';
import { buildPackingLists } from '@domain/shipping/PackingList';
import { appendAuditLog, loadGmCodeList, loadGmLabelSpecs, loadTrailerInfo } from '@presentation/gateway';
import type { GmDailyPlanRow } from '@domain/shipping/GmDailyPlanRow';
import { downloadBlob, downloadBytes } from '@presentation/hooks/useExcelImport';
import { getDocChecks, setDocCheck, type CheckKey } from '@presentation/gateway';
import { resolveGmDestination } from '@domain/shipping/GmCodes';
import { ASN_REQUIRED_DOCS, buildAsn } from '@domain/shipping/AsnBuilder';
import { loadAsnLog, logAsn } from '@presentation/gateway';
import { loadAsnDestinations } from '@presentation/gateway';
import { loadDelfor830 } from '@presentation/gateway';
import { loadAsnTime, saveAsnTime } from '@presentation/gateway';
import { TYPE_META } from '@presentation/features/documentacion/docMeta';
import { templateFileName, generateFilledDocs } from '@presentation/features/documentacion/generateFilledDocs';
import { TemplateSlot } from '@presentation/features/documentacion/TemplateSlot';

export interface DestGroupProps {
  dest: DocDestination;
  planRows: GmDailyPlanRow[];
  planDate: string;
  catalogPiecesPerPallet: Record<string, number>;
  onRemove: (id: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  defaultOpen?: boolean;
}

export function DestGroup({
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
    // Hoja de salida: se hace por fuera; este cuadrito solo marca que ya existe
    { key: 'salida', label: 'Salida' },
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
      const { default: JSZip } = await import('jszip');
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

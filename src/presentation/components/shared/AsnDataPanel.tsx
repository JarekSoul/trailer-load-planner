/**
 * AsnDataPanel
 * Datos del ASN en Documentación: carga de los EDI 830 (DELFOR), tabla de destinos
 * (planta, SCAC, Carrier's Ref, UOM) y alarma cuando Etiquetas no coincide con el 830.
 */
import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, FileUp } from 'lucide-react';
import { type AsnDestConfig } from '@domain/shipping/AsnDestinations';
import { loadAsnDestinations, saveAsnDestinations } from '@infrastructure/edi/AsnDestinations';
import { compareSpecsWith830 } from '@domain/shipping/AsnBuilder';
import { loadGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { applyCumUpdates, isDeljit, mergeDelfor830, parseDelfor830, parseDeljitCum } from '@domain/shipping/Delfor830';
import { loadDelfor830, saveDelfor830 } from '@infrastructure/edi/Delfor830';

interface Props {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

type FieldKey =
  | 'plantCode'
  | 'scac'
  | 'carrierRef'
  | 'uom'
  | 'method'
  | 'packagingLevel'
  | 'dock'
  | 'typeOfPackage';
const FIELDS: { key: FieldKey; label: string; width: string; optional?: boolean }[] = [
  { key: 'plantCode', label: 'Planta (Ship to)', width: 'w-24' },
  { key: 'scac', label: 'SCAC', width: 'w-20' },
  { key: 'carrierRef', label: "Carrier's Ref", width: 'w-28' },
  { key: 'uom', label: 'UOM', width: 'w-16' },
  { key: 'method', label: 'Método', width: 'w-14' },
  { key: 'packagingLevel', label: 'Nivel empaque', width: 'w-14', optional: true },
  { key: 'dock', label: 'Dock', width: 'w-24', optional: true },
  { key: 'typeOfPackage', label: 'Tipo paquete', width: 'w-28', optional: true },
];

export function AsnDataPanel({ onNotify }: Props) {
  const [open, setOpen] = useState(false);
  const [dests, setDests] = useState<AsnDestConfig[]>(() => loadAsnDestinations());
  const [entries, setEntries] = useState(() => loadDelfor830());
  const fileRef = useRef<HTMLInputElement>(null);
  const discrepancies = useMemo(
    () => compareSpecsWith830(loadGmLabelSpecs(), entries, dests),
    [entries, dests],
  );
  const lastCum =
    entries
      .map((e) => e.cumDate)
      .sort()
      .at(-1) ?? '';

  /** Valores distintos que el 830 trae para el destino (dock "0" es relleno, no cuenta). */
  const from830 = (d: AsnDestConfig, key: 'dock' | 'typeOfPackage'): string[] => {
    const plants = [d.plantCode, ...d.altPlants].filter(Boolean);
    const vals = entries
      .filter((e) => plants.includes(e.plant))
      .map((e) => (key === 'dock' ? e.receivingDock : e.typeOfPackage))
      .filter((v) => v && v !== '0');
    return Array.from(new Set(vals));
  };

  const update = (gmCode: string, key: (typeof FIELDS)[number]['key'], value: string) => {
    const next = dests.map((d) =>
      d.gmCode === gmCode ? { ...d, [key]: value.trim().toUpperCase() } : d,
    );
    setDests(next);
    saveAsnDestinations(next);
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    let merged = loadDelfor830();
    let total = 0;
    for (const f of Array.from(files)) {
      const text = await f.text();
      if (isDeljit(text)) {
        // EDI diario: solo actualiza el acumulado enviado
        const cum = parseDeljitCum(text);
        total += cum.length;
        merged = applyCumUpdates(merged, cum);
        continue;
      }
      const found = parseDelfor830(text);
      total += found.length;
      merged = mergeDelfor830(merged, found);
    }
    if (total === 0) {
      onNotify('error', 'No encontré renglones de 830 (revisa que sean los CSV DELFOR de GM).');
      return;
    }
    saveDelfor830(merged);
    setEntries(merged);
    onNotify(
      'success',
      `EDI cargado: ${total} renglón(es) leídos, ${merged.length} partes por planta guardadas.`,
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white" data-testid="asn-panel">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-slate-700"
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        Datos del ASN
        <span className="text-xs font-normal text-slate-500">
          {entries.length > 0
            ? `830 cargado (${entries.length} partes, acumulado al ${lastCum || '—'})`
            : 'sin 830 cargado'}
        </span>
        {discrepancies.length > 0 && (
          <span className="ml-auto flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5" /> {discrepancies.length} diferencia(s) Etiquetas
            vs 830
          </span>
        )}
      </button>
      {open && (
        <div className="space-y-4 border-t border-slate-100 px-4 pb-4 pt-3 text-xs">
          <div>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".csv"
              className="hidden"
              data-testid="asn-830-input"
              onChange={(e) => {
                void handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 rounded border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileUp className="h-4 w-4" /> Cargar EDI (830 o diario)
            </button>
            <p className="mt-1 text-slate-500">
              Del 830 salen el PO, tipo de paquete, dock, STD y el acumulado de cada parte. El EDI
              diario (DELJIT) solo actualiza el acumulado; también se toma solo al importar el EDI
              del día. Puedes subir varios archivos.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-1 pr-2 font-medium">Destino</th>
                  {FIELDS.map((f) => (
                    <th key={f.key} className="py-1 pr-2 font-medium">
                      {f.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dests.map((d) => (
                  <tr key={d.gmCode} className="border-t border-slate-100">
                    <td className="py-1 pr-2 text-slate-700">{d.label}</td>
                    {FIELDS.map((f) => {
                      const ediVals =
                        f.key === 'dock' || f.key === 'typeOfPackage' ? from830(d, f.key) : [];
                      if (ediVals.length > 0)
                        return (
                          <td key={f.key} className="py-1 pr-2">
                            <input
                              aria-label={`${f.label} ${d.label}`}
                              readOnly
                              title="Viene del 830 (tiene prioridad sobre lo capturado)"
                              value={ediVals.join(' / ')}
                              className={`${ediVals.length > 1 ? 'w-40' : f.width} rounded border border-sky-300 bg-sky-50 px-1.5 py-1 font-mono text-sky-900`}
                            />
                          </td>
                        );
                      return (
                        <td key={f.key} className="py-1 pr-2">
                          <input
                            aria-label={`${f.label} ${d.label}`}
                            value={d[f.key]}
                            onChange={(e) => update(d.gmCode, f.key, e.target.value)}
                            className={`${f.width} rounded border px-1.5 py-1 font-mono ${
                              d[f.key] || f.optional
                                ? 'border-slate-300'
                                : 'border-amber-300 bg-amber-50'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-slate-500">
              Lo marcado en amarillo falta capturar; sin eso el ASN sale con esa columna vacía. Lo
              azul viene del 830 y tiene prioridad (Dock y Tipo paquete); si el 830 no trae la parte
              se usa lo capturado.
            </p>
          </div>

          {discrepancies.length > 0 && (
            <div data-testid="asn-discrepancies">
              <div className="mb-1 font-semibold text-amber-800">
                Etiquetas vs 830 (corrige la hoja Etiquetas de la lista de códigos)
              </div>
              <ul className="space-y-0.5">
                {discrepancies.map((x) => (
                  <li key={`${x.destination}-${x.partCode}-${x.field}`} className="text-slate-700">
                    {x.destination} · {x.partCode} · {x.field}: Etiquetas{' '}
                    <span className="font-mono">{x.etiquetas}</span> · 830{' '}
                    <span className="font-mono">{x.edi830}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

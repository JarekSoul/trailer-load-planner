/**
 * DocumentacionPage
 * Shows one collapsible group per destination, each with 4 template slots:
 * Etiquetas · Documento PL · Documento CI · Documento BOL.
 * The user can add extra destinations and remove non-seeded ones.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { addDocDestination, loadDocDestinations, removeDocDestination, type DocDestination } from '@infrastructure/storage/DocDestinationRepository';
import { TAG_GUIDE } from '@domain/shipping/DocTags';
import { todayYYYYMMDD } from '@domain/shipping/EdiPlanning';
import { loadGmPlanHistory } from '@infrastructure/index';
import { AsnDataPanel } from '@presentation/components/shared/AsnDataPanel';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { toIso } from '@presentation/features/documentacion/docMeta';
import { DestGroup } from '@presentation/features/documentacion/DestGroup';
import { AddDestForm } from '@presentation/features/documentacion/AddDestForm';

interface Props {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

// ─── Visual config per document type ─────────────────────────────────────────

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

import { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Plus, Save, Trash2 } from 'lucide-react';
import type { Destination, PartNumber, Trailer, TrailerType } from '@domain/entities';
import { container } from '@infrastructure/index';
import { TrailerView } from '../components/trailer/TrailerView';
import { useCatalogStore } from '../stores/useCatalogStore';

interface FillRulesPageProps {
  onOpenExcelImport: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function FillRulesPage({ onOpenExcelImport, onNotify }: FillRulesPageProps) {
  const {
    parts,
    destinations,
    trailerTypes,
    savePartRule,
    deletePartRule,
    saveTrailerType,
    addDestination,
    saveDestination,
    deleteDestination,
  } = useCatalogStore();

  const [newDest, setNewDest] = useState({ name: '', unloadOrder: '' });

  const [selectedPreviewCode, setSelectedPreviewCode] = useState<string>(parts[0]?.code ?? '');
  const [newPart, setNewPart] = useState({
    code: '',
    description: '',
    palletsPerFullTrailer: 26,
    piecesPerFullTrailer: 13000,
    stackable: false,
    color: '#0891b2',
  });
  const [newType, setNewType] = useState<TrailerType>({
    id: '',
    name: '',
    lengthIn: 636,
    widthIn: 98,
    palletsWide: 2,
    maxDestinations: 2,
  });

  const referenceTrailerType = trailerTypes[0]!;
  const partsByCode = useMemo(() => new Map(parts.map((p) => [p.code, p])), [parts]);
  const destinationsById = useMemo(
    () => new Map(destinations.map((d) => [d.id, d])),
    [destinations],
  );

  const previewPart = partsByCode.get(selectedPreviewCode) ?? parts[0];

  const miniTrailerSummary = useMemo(() => {
    if (!previewPart) return null;
    const dummyTrailer: Trailer = {
      id: 'Vista previa lleno',
      typeId: referenceTrailerType.id,
      destinationIds: [],
      pallets: [],
    };
    const added = container.useCases.addPartToTrailer.execute({
      trailer: dummyTrailer,
      trailerType: referenceTrailerType,
      part: previewPart,
      pieces: previewPart.fillRule.piecesPerFullTrailer,
      destinationId: destinations[0]?.id ?? 'destino',
      partsByCode,
      idSeed: 'preview',
    });

    return container.useCases.inspectTrailer.summarize({
      trailer: added.trailer,
      trailerType: referenceTrailerType,
      partsByCode,
      destinationsById,
    });
  }, [previewPart, referenceTrailerType, destinations, partsByCode, destinationsById]);

  const handleUpdatePart = async (part: PartNumber, patch: Partial<PartNumber['fillRule']> & { description?: string; color?: string }) => {
    try {
      await savePartRule({
        code: part.code,
        description: patch.description ?? part.description,
        color: patch.color ?? part.color,
        allowedDestinations: part.allowedDestinations,
        fillRule: {
          ...part.fillRule,
          palletsPerFullTrailer:
            patch.palletsPerFullTrailer ?? part.fillRule.palletsPerFullTrailer,
          piecesPerFullTrailer:
            patch.piecesPerFullTrailer ?? part.fillRule.piecesPerFullTrailer,
          stackable: patch.stackable ?? part.fillRule.stackable,
          overrideDims:
            patch.overrideDims !== undefined ? patch.overrideDims : part.fillRule.overrideDims,
        },
      });
      setSelectedPreviewCode(part.code);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Regla inválida.');
    }
  };

  const handleCreatePart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPart.code.trim()) {
      onNotify('error', 'Captura el código de número de parte.');
      return;
    }
    try {
      await savePartRule({
        code: newPart.code.trim(),
        description: newPart.description.trim() || newPart.code.trim(),
        color: newPart.color,
        fillRule: {
          palletsPerFullTrailer: Number(newPart.palletsPerFullTrailer),
          piecesPerFullTrailer: Number(newPart.piecesPerFullTrailer),
          stackable: newPart.stackable,
        },
      });
      setSelectedPreviewCode(newPart.code.trim());
      setNewPart({
        code: '',
        description: '',
        palletsPerFullTrailer: 26,
        piecesPerFullTrailer: 13000,
        stackable: false,
        color: '#0891b2',
      });
      onNotify('success', 'Número de parte agregado.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al guardar regla.');
    }
  };

  const handleSaveTrailerType = async (t: TrailerType) => {
    try {
      await saveTrailerType(t);
      onNotify('success', `Tipo "${t.name}" guardado.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error en tipo de trailer.');
    }
  };

  const handleCreateTrailerType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newType.id.trim() || !newType.name.trim()) {
      onNotify('error', 'Captura ID y nombre para el nuevo tipo de trailer.');
      return;
    }
    await handleSaveTrailerType({ ...newType, id: newType.id.trim().toUpperCase() });
    setNewType({
      id: '',
      name: '',
      lengthIn: 636,
      widthIn: 98,
      palletsWide: 2,
      maxDestinations: 2,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Reglas de llenado ("el trailer se llena con X tarimas = Y piezas")
          </h2>
          <p className="text-xs text-slate-500">
            Al editar cualquier regla se recalculan piezas por tarima y tamaño visual al instante.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenExcelImport}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
        >
          <FileSpreadsheet className="h-4 w-4" />
          Importar / Plantilla Excel
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-9">
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">No. Parte</th>
                  <th className="px-3 py-2.5">Descripción</th>
                  <th className="px-3 py-2.5">Tarimas / Trailer</th>
                  <th className="px-3 py-2.5">Piezas / Trailer</th>
                  <th className="px-3 py-2.5">Pzs / Tarima</th>
                  <th className="px-3 py-2.5">Largo visual</th>
                  <th className="px-3 py-2.5">Apilable</th>
                  <th className="px-3 py-2.5">Color</th>
                  <th className="px-3 py-2.5 text-right">Eliminar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {parts.map((part) => {
                  const computed = container.useCases.computeFillRuleMetrics.compute(
                    part,
                    referenceTrailerType,
                  );
                  const isSelected = previewPart?.code === part.code;
                  return (
                    <tr
                      key={part.code}
                      onClick={() => setSelectedPreviewCode(part.code)}
                      className={`cursor-pointer transition ${
                        isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-3 py-2 font-bold text-slate-900">{part.code}</td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={part.description}
                          aria-label={`Descripción ${part.code}`}
                          onChange={(e) =>
                            void handleUpdatePart(part, { description: e.target.value })
                          }
                          className="w-40 rounded border border-slate-200 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <NumericRuleInput
                          ariaLabel={`Tarimas por trailer ${part.code}`}
                          value={part.fillRule.palletsPerFullTrailer}
                          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs font-semibold focus:border-blue-500 focus:outline-none"
                          onValidChange={(val) =>
                            void handleUpdatePart(part, { palletsPerFullTrailer: val })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <NumericRuleInput
                          ariaLabel={`Piezas por trailer ${part.code}`}
                          value={part.fillRule.piecesPerFullTrailer}
                          className="w-24 rounded border border-slate-200 px-2 py-1 text-xs font-semibold focus:border-blue-500 focus:outline-none"
                          onValidChange={(val) =>
                            void handleUpdatePart(part, { piecesPerFullTrailer: val })
                          }
                        />
                      </td>
                      <td className="px-3 py-2 font-semibold tabular-nums text-slate-700">
                        {Math.round(computed.piecesPerPallet * 10) / 10}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-600">
                        {Math.round(computed.visualLengthIn * 10) / 10}"
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Apilable ${part.code}`}
                          checked={part.fillRule.stackable}
                          onChange={(e) =>
                            void handleUpdatePart(part, { stackable: e.target.checked })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="color"
                          aria-label={`Color ${part.code}`}
                          value={part.color}
                          onChange={(e) => void handleUpdatePart(part, { color: e.target.value })}
                          className="h-7 w-10 cursor-pointer rounded border border-slate-200"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          aria-label={`Eliminar ${part.code}`}
                          title={`Eliminar ${part.code}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void deletePartRule(part.code).then(() => {
                              onNotify('info', `Número de parte ${part.code} eliminado.`);
                            });
                          }}
                          className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleCreatePart}
            className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Nuevo No. Parte</label>
              <input
                type="text"
                value={newPart.code}
                onChange={(e) => setNewPart((s) => ({ ...s, code: e.target.value }))}
                placeholder="NP-9001"
                className="mt-1 w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Descripción</label>
              <input
                type="text"
                value={newPart.description}
                onChange={(e) => setNewPart((s) => ({ ...s, description: e.target.value }))}
                placeholder="Descripción"
                className="mt-1 w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Tarimas</label>
              <input
                type="number"
                min={1}
                value={newPart.palletsPerFullTrailer}
                onChange={(e) =>
                  setNewPart((s) => ({ ...s, palletsPerFullTrailer: Number(e.target.value) }))
                }
                className="mt-1 w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Piezas</label>
              <input
                type="number"
                min={1}
                value={newPart.piecesPerFullTrailer}
                onChange={(e) =>
                  setNewPart((s) => ({ ...s, piecesPerFullTrailer: Number(e.target.value) }))
                }
                className="mt-1 w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <label className="flex items-center gap-1.5 pb-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={newPart.stackable}
                onChange={(e) => setNewPart((s) => ({ ...s, stackable: e.target.checked }))}
              />
              Apilable
            </label>
            <input
              type="color"
              value={newPart.color}
              onChange={(e) => setNewPart((s) => ({ ...s, color: e.target.value }))}
              className="h-8 w-10 rounded border border-slate-300"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              Agregar parte
            </button>
          </form>
        </div>

        {/* Mini vista previa del trailer lleno */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm xl:col-span-3">
          <h3 className="text-sm font-bold text-slate-900">
            Vista previa lleno: {previewPart?.code ?? '-'}
          </h3>
          <p className="mb-3 text-xs text-slate-500">
            {previewPart
              ? `${previewPart.fillRule.palletsPerFullTrailer} tarimas = ${previewPart.fillRule.piecesPerFullTrailer.toLocaleString('es-MX')} pzs`
              : ''}
          </p>
          {miniTrailerSummary && <TrailerView summary={miniTrailerSummary} compact />}
        </div>
      </div>

      {/* Sección Tipos de Trailer */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900">Tipos de trailer disponibles</h3>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Nombre</th>
                <th className="px-3 py-2">Largo (in)</th>
                <th className="px-3 py-2">Ancho (in)</th>
                <th className="px-3 py-2">Tarimas ancho</th>
                <th className="px-3 py-2">Máx. destinos</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {trailerTypes.map((t) => (
                <TrailerTypeRow key={t.id} trailerType={t} onSave={handleSaveTrailerType} />
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={handleCreateTrailerType} className="flex flex-wrap items-end gap-2 pt-2">
          <input
            type="text"
            placeholder="ID (ej. RABON_20FT)"
            value={newType.id}
            onChange={(e) => setNewType((s) => ({ ...s, id: e.target.value }))}
            className="w-32 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="text"
            placeholder="Nombre"
            value={newType.name}
            onChange={(e) => setNewType((s) => ({ ...s, name: e.target.value }))}
            className="w-40 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            placeholder="Largo in"
            value={newType.lengthIn}
            onChange={(e) => setNewType((s) => ({ ...s, lengthIn: Number(e.target.value) }))}
            className="w-24 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            placeholder="Ancho in"
            value={newType.widthIn}
            onChange={(e) => setNewType((s) => ({ ...s, widthIn: Number(e.target.value) }))}
            className="w-24 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            placeholder="Ancho tarimas"
            value={newType.palletsWide}
            onChange={(e) => setNewType((s) => ({ ...s, palletsWide: Number(e.target.value) }))}
            className="w-24 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            placeholder="Máx dest."
            value={newType.maxDestinations}
            onChange={(e) =>
              setNewType((s) => ({ ...s, maxDestinations: Number(e.target.value) }))
            }
            className="w-24 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar tipo
          </button>
        </form>
      </div>

      {/* Sección Destinos */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Destinos disponibles</h3>
            <p className="text-xs text-slate-500">
              Agrega, edita o elimina destinos y define su orden de descarga (LIFO).
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Nombre del destino</th>
                <th className="px-3 py-2">Orden descarga (LIFO)</th>
                <th className="px-3 py-2 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {destinations.map((dest) => (
                <DestinationRow
                  key={dest.id}
                  destination={dest}
                  onSave={async (updated) => {
                    await saveDestination(updated);
                    onNotify('success', `Destino "${updated.name}" guardado.`);
                  }}
                  onDelete={async () => {
                    await deleteDestination(dest.id);
                    onNotify('info', `Destino "${dest.name}" eliminado.`);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newDest.name.trim()) {
              onNotify('error', 'Captura el nombre del destino.');
              return;
            }
            const orderNum = newDest.unloadOrder.trim() ? Number(newDest.unloadOrder) : undefined;
            void addDestination(newDest.name.trim(), orderNum).then((created) => {
              setNewDest({ name: '', unloadOrder: '' });
              onNotify('success', `Destino "${created.name}" agregado.`);
            });
          }}
          className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
        >
          <input
            type="text"
            placeholder="Nombre destino (ej. SILAO)"
            aria-label="Nuevo nombre destino"
            value={newDest.name}
            onChange={(e) => setNewDest((s) => ({ ...s, name: e.target.value }))}
            className="w-56 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            min={1}
            placeholder="Orden descarga (opcional)"
            aria-label="Nuevo orden descarga"
            value={newDest.unloadOrder}
            onChange={(e) => setNewDest((s) => ({ ...s, unloadOrder: e.target.value }))}
            className="w-40 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar destino
          </button>
        </form>
      </div>
    </div>
  );
}

function NumericRuleInput({
  value,
  ariaLabel,
  className,
  onValidChange,
}: {
  value: number;
  ariaLabel: string;
  className: string;
  onValidChange: (val: number) => void;
}) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  return (
    <input
      type="number"
      min={1}
      aria-label={ariaLabel}
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const num = Number(next);
        if (Number.isFinite(num) && num > 0) {
          onValidChange(num);
        }
      }}
      onBlur={() => {
        const num = Number(text);
        if (!Number.isFinite(num) || num <= 0) {
          setText(String(value));
        }
      }}
      className={className}
    />
  );
}

function TrailerTypeRow({
  trailerType,
  onSave,
}: {
  trailerType: TrailerType;
  onSave: (t: TrailerType) => Promise<void>;
}) {
  const [draft, setDraft] = useState<TrailerType>(trailerType);

  return (
    <tr>
      <td className="px-3 py-2 font-mono font-semibold text-slate-800">{draft.id}</td>
      <td className="px-3 py-2">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className="w-36 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          value={draft.lengthIn}
          onChange={(e) => setDraft((d) => ({ ...d, lengthIn: Number(e.target.value) }))}
          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          value={draft.widthIn}
          onChange={(e) => setDraft((d) => ({ ...d, widthIn: Number(e.target.value) }))}
          className="w-20 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          min={1}
          value={draft.palletsWide}
          onChange={(e) => setDraft((d) => ({ ...d, palletsWide: Number(e.target.value) }))}
          className="w-16 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          min={1}
          value={draft.maxDestinations}
          onChange={(e) => setDraft((d) => ({ ...d, maxDestinations: Number(e.target.value) }))}
          className="w-16 rounded border border-slate-200 px-2 py-1 text-xs"
        />
      </td>
      <td className="px-3 py-2">
        <button
          type="button"
          onClick={() => void onSave(draft)}
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <Save className="h-3.5 w-3.5" />
          Guardar
        </button>
      </td>
    </tr>
  );
}

function DestinationRow({
  destination,
  onSave,
  onDelete,
}: {
  destination: Destination;
  onSave: (d: Destination) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Destination>(destination);

  useEffect(() => {
    setDraft(destination);
  }, [destination]);

  return (
    <tr>
      <td className="px-3 py-2 font-mono font-semibold text-slate-700">{draft.id}</td>
      <td className="px-3 py-2">
        <input
          type="text"
          aria-label={`Nombre destino ${destination.id}`}
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className="w-56 rounded border border-slate-200 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
        />
      </td>
      <td className="px-3 py-2">
        <input
          type="number"
          min={1}
          aria-label={`Orden destino ${destination.id}`}
          value={draft.unloadOrder ?? ''}
          onChange={(e) =>
            setDraft((d) => ({
              ...d,
              unloadOrder: e.target.value ? Number(e.target.value) : undefined,
            }))
          }
          className="w-24 rounded border border-slate-200 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
        />
      </td>
      <td className="px-3 py-2 text-right">
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Guardar destino ${destination.id}`}
            onClick={() => void onSave(draft)}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Save className="h-3.5 w-3.5" />
            Guardar
          </button>
          <button
            type="button"
            aria-label={`Eliminar destino ${destination.id}`}
            title={`Eliminar destino ${destination.id}`}
            onClick={() => void onDelete()}
            className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </td>
    </tr>
  );
}

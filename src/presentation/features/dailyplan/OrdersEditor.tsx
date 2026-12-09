import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { type PartNumber } from '@domain/entities/PartNumber';
import { type Destination } from '@domain/entities/Destination';

interface OrdersEditorProps {
  orders: ReadonlyArray<{ partCode: string; destinationId: string; pieces: number }>;
  parts: PartNumber[];
  destinations: Destination[];
  destinationsById: Map<string, Destination>;
  onAdd: (order: { partCode: string; destinationId: string; pieces: number }) => void;
  onRemove: (index: number) => void;
}

/** "Pedidos del día": lista editable y formulario para agregar una línea. */
export function OrdersEditor({ orders, parts, destinations, destinationsById, onAdd, onRemove }: OrdersEditorProps) {
  const [newOrderPart, setNewOrderPart] = useState(parts[0]?.code ?? '');
  const [newOrderDest, setNewOrderDest] = useState(destinations[0]?.id ?? '');
  const [newOrderPieces, setNewOrderPieces] = useState('1500');

  const handleAddOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const pieces = Number(newOrderPieces);
    const partCode = newOrderPart || parts[0]?.code;
    const destinationId = newOrderDest || destinations[0]?.id;
    if (!partCode || !destinationId || !Number.isFinite(pieces) || pieces <= 0) return;
    onAdd({ partCode, destinationId, pieces });
  };

  return (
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
                    onClick={() => onRemove(idx)}
              className="text-slate-400 hover:text-red-600 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  </details>
  );
}

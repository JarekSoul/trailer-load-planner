import { AlertTriangle } from 'lucide-react';

/** Diálogo propio (sin window.confirm) para avisos que el usuario puede aceptar. */
export function ConfirmDialog({
  messages,
  confirmLabel,
  altLabel,
  onAlt,
  onConfirm,
  onCancel,
}: {
  messages: string[];
  confirmLabel: string;
  /** Segunda opción (p. ej. "Sin adelantar"), entre Cancelar y la principal. */
  altLabel?: string;
  onAlt?: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-text"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div id="confirm-dialog-text" className="space-y-1.5 text-sm font-medium text-slate-800">
            {messages.map((m) => (
              <p key={m}>{m}</p>
            ))}
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancelar
          </button>
          {altLabel && onAlt && (
            <button
              type="button"
              onClick={onAlt}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              {altLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

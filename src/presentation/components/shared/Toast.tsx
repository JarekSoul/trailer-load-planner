import { CheckCircle2, AlertTriangle, X } from 'lucide-react';

export interface ToastMessage {
  type: 'success' | 'error' | 'info';
  text: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onClose: () => void;
}

export function Toast({ toast, onClose }: ToastProps) {
  if (!toast) return null;

  const styles =
    toast.type === 'error'
      ? 'border-red-300 bg-red-50 text-red-900'
      : toast.type === 'success'
        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
        : 'border-sky-300 bg-sky-50 text-sky-900';

  return (
    <div
      role="status"
      className={`fixed bottom-4 right-4 z-50 flex max-w-md items-center gap-3 rounded-lg border px-4 py-3 shadow-lg ${styles}`}
    >
      {toast.type === 'error' ? (
        <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
      ) : (
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
      )}
      <span className="text-sm font-medium">{toast.text}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar notificación"
        className="ml-auto rounded p-1 hover:bg-black/5"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

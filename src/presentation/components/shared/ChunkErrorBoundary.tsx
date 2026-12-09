import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  failed: boolean;
}

/**
 * Si una pantalla diferida no se puede descargar (sin red, o salió una versión nueva mientras
 * estaba abierta la app), muestra un aviso con "Recargar" en vez de dejar la pantalla en blanco.
 * Lo pendiente de guardar se escribe solo al recargar (installFlushOnExit).
 */
export class ChunkErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('No se pudo cargar la pantalla', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="m-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">No se pudo cargar esta pantalla.</p>
        <p className="mt-1">Revisa tu conexión o recarga la página; tu trabajo guardado no se pierde.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-3 rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700"
        >
          Recargar
        </button>
      </div>
    );
  }
}

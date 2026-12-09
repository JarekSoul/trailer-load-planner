import { render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChunkErrorBoundary } from '@presentation/components/shared/ChunkErrorBoundary';

function Boom(): never {
  throw new Error('chunk fallido');
}

describe('ChunkErrorBoundary', () => {
  const original = window.location;
  afterEach(() => {
    Object.defineProperty(window, 'location', { value: original, configurable: true });
    vi.restoreAllMocks();
  });

  it('muestra los hijos cuando no hay error', () => {
    render(<ChunkErrorBoundary><p>contenido</p></ChunkErrorBoundary>);
    expect(screen.getByText('contenido')).toBeTruthy();
  });

  it('muestra el aviso cuando un hijo falla', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ChunkErrorBoundary><Boom /></ChunkErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar esta pantalla');
  });

  it('el botón Recargar recarga la página', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { value: { reload }, configurable: true });
    render(<ChunkErrorBoundary><Boom /></ChunkErrorBoundary>);
    fireEvent.click(screen.getByRole('button', { name: 'Recargar' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

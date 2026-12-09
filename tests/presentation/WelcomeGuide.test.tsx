import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WelcomeGuide } from '@presentation/components/shared/WelcomeGuide';
import { usePlanStore } from '@presentation/stores/usePlanStore';

beforeEach(() => {
  window.localStorage.clear();
  usePlanStore.setState({ orders: [], plan: null, ediTodayOrders: [], ediUpcomingDays: [] });
});

describe('guía para usuario nuevo', () => {
  it('se muestra cuando no hay pedidos, EDI ni plan', () => {
    render(<WelcomeGuide onGo={() => {}} />);
    expect(screen.getByRole('region', { name: 'Guía de inicio' })).toBeTruthy();
  });

  it('los botones llevan a la pestaña indicada', () => {
    const onGo = vi.fn();
    render(<WelcomeGuide onGo={onGo} />);
    fireEvent.click(screen.getByText('Ir a Documentación'));
    expect(onGo).toHaveBeenCalledWith('documentacion');
  });

  it('al cerrarla no vuelve a aparecer', () => {
    const { unmount } = render(<WelcomeGuide onGo={() => {}} />);
    fireEvent.click(screen.getByText('Entendido, no mostrar más'));
    expect(screen.queryByRole('region', { name: 'Guía de inicio' })).toBeNull();
    unmount();
    render(<WelcomeGuide onGo={() => {}} />);
    expect(screen.queryByRole('region', { name: 'Guía de inicio' })).toBeNull();
  });

  it('no sale si ya hay pedidos cargados', () => {
    usePlanStore.setState({ orders: [{ date: '2026-12-09', partCode: 'X', pieces: 1, destinationId: 'd' }] });
    render(<WelcomeGuide onGo={() => {}} />);
    expect(screen.queryByRole('region', { name: 'Guía de inicio' })).toBeNull();
  });
});

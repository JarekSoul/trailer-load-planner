import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { useWeeklyPlanStore } from '@presentation/stores/useWeeklyPlanStore';
import { WeeklyPlannerPage } from '@presentation/pages/WeeklyPlannerPage';

const initialWeekly = useWeeklyPlanStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0)); // lunes 30 nov 2026
  window.localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Planeador semanal: domingo opcional', () => {
  it('"Agregar domingo" suma el 7º día y el botón cambia a "Quitar domingo"', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<WeeklyPlannerPage onNotify={() => {}} />);
    expect(useWeeklyPlanStore.getState().plan.days).toHaveLength(6);
    await user.click(await screen.findByRole('button', { name: 'Agregar domingo' }));
    expect(useWeeklyPlanStore.getState().plan.days).toHaveLength(7);
    await user.click(await screen.findByRole('button', { name: 'Quitar domingo' }));
    expect(useWeeklyPlanStore.getState().plan.days).toHaveLength(6);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as Infra from '@infrastructure/index';
import type { EdiParseResult } from '@infrastructure/index';
import { EdiImportModal } from '@presentation/components/shared/EdiImportModal';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';

const parsed = vi.hoisted(() => ({ result: null as null | EdiParseResult }));

vi.mock('@infrastructure/index', async (importOriginal) => {
  const actual = await importOriginal<typeof Infra>();
  return { ...actual, parseEdiFiles: () => parsed.result! };
});

const SLP = 'GM SAN LUIS P';
const SLP_PART = '26456296';
const OTHER_PART = 'X-SIN-CAPACIDAD';
const OTHER_DEST = 'CLIENTE SIN REGLA';

function result(todaySlp: number, weekSlp: number): EdiParseResult {
  const order = (partCode: string, destinationName: string, pieces: number) => ({
    partCode,
    destinationName,
    destinationId: destinationName,
    pieces,
  });
  return {
    orders: todaySlp > 0 ? [order(SLP_PART, SLP, todaySlp)] : [],
    tomorrowOrders: [],
    nextDay: '20261201',
    nextDayIncludes: ['20261201'],
    upcomingDays: [],
    weeklyOrders: [
      { ...order(SLP_PART, SLP, weekSlp), dates: ['20261201', '20261202'] },
      { ...order(OTHER_PART, OTHER_DEST, 500), dates: ['20261201'] },
    ],
    weekEnd: '20261206',
    demandByDate: {},
    filesProcessed: 1,
    rowsFound: todaySlp > 0 ? 1 : 0,
    rowsSkipped: 0,
    unknownParts: [],
    errors: [],
  };
}

async function openWithAdvance(todaySlp: number, weekSlp: number) {
  const user = userEvent.setup();
  parsed.result = result(todaySlp, weekSlp);
  const { container } = render(<EdiImportModal open onClose={vi.fn()} onApplied={vi.fn()} />);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  await user.upload(input, new File(['x'], 'edi.csv', { type: 'text/csv' }));
  await user.click(await screen.findByRole('checkbox', { name: /adelantar pedidos de esta semana/ }));
  return user;
}

/** Fila de la tabla de adelanto (la que tiene el campo "Adelantar …"). */
const row = (part: string) =>
  screen.getByRole('spinbutton', { name: new RegExp(`^Adelantar ${part} `) }).closest('tr')!;
const pzs = (part: string, dest: string) =>
  screen.getByRole('spinbutton', { name: `Adelantar ${part} ${dest}` }) as HTMLInputElement;

beforeEach(() => {
  window.localStorage.clear();
  useCatalogStore.setState({ parts: [] });
});

describe('EDI: adelantar por camiones (no por porcentaje)', () => {
  it('muestra 0 / Todo / Medio camión / Camión completo / 2 camiones / N camiones / pzs, sin 25 % ni 50 %', async () => {
    // Hoy 200 pzs de SLP (1,400 por camión); semana 10,000.
    const user = await openWithAdvance(200, 10000);
    const r = within(row(SLP_PART));
    expect(r.queryByRole('button', { name: '25%' })).not.toBeInTheDocument();
    expect(r.queryByRole('button', { name: '50%' })).not.toBeInTheDocument();
    expect(r.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '0',
      'Todo',
      'Medio camión (+500)',
      'Camión completo (+1,200)',
      '2 camiones (+2,600)',
    ]);
    expect(r.getByText('pzs')).toBeInTheDocument();

    await user.click(r.getByRole('button', { name: 'Medio camión (+500)' }));
    expect(pzs(SLP_PART, SLP).value).toBe('500');
    await user.click(r.getByRole('button', { name: 'Camión completo (+1,200)' }));
    expect(pzs(SLP_PART, SLP).value).toBe('1200');
    await user.click(r.getByRole('button', { name: '2 camiones (+2,600)' }));
    expect(pzs(SLP_PART, SLP).value).toBe('2600');

    // 4 camiones = 1,200 + 3 × 1,400 = 5,400.
    const trucks = r.getByRole('spinbutton', { name: `Camiones de ${SLP_PART} ${SLP}` });
    await user.type(trucks, '4');
    expect(pzs(SLP_PART, SLP).value).toBe('5400');
    expect(r.getByText('(+5,400)')).toBeInTheDocument();
    // Menos de 3 no cambia nada.
    await user.clear(trucks);
    await user.type(trucks, '2');
    expect(pzs(SLP_PART, SLP).value).toBe('5400');

    await user.click(r.getByRole('button', { name: 'Todo' }));
    expect(pzs(SLP_PART, SLP).value).toBe('10000');
    await user.click(r.getByRole('button', { name: '0' }));
    expect(pzs(SLP_PART, SLP).value).toBe('0');
  });

  it('todo se topa en lo disponible de la semana', async () => {
    // Semana 3,000: completo 1,400; 2 camiones 2,800; N camiones topado en 3,000.
    const user = await openWithAdvance(0, 3000);
    const r = within(row(SLP_PART));
    expect(r.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '0',
      'Todo',
      'Medio camión (+700)',
      'Camión completo (+1,400)',
      '2 camiones (+2,800)',
    ]);
    await user.type(r.getByRole('spinbutton', { name: `Camiones de ${SLP_PART} ${SLP}` }), '5');
    expect(pzs(SLP_PART, SLP).value).toBe('3000');

    const input = pzs(SLP_PART, SLP);
    await user.clear(input);
    await user.type(input, '99999');
    expect(input.value).toBe('3000');
  });

  it('con poco disponible no repite botones', async () => {
    // Semana 600 < medio camión: solo "Camión completo (+600)".
    await openWithAdvance(0, 600);
    expect(within(row(SLP_PART)).getAllByRole('button').map((b) => b.textContent)).toEqual([
      '0',
      'Todo',
      'Camión completo (+600)',
    ]);
  });

  it('parte sin capacidad conocida: solo 0 / Todo / pzs', async () => {
    await openWithAdvance(0, 3000);
    const r = within(row(OTHER_PART));
    expect(r.getAllByRole('button').map((b) => b.textContent)).toEqual(['0', 'Todo']);
    expect(r.queryByRole('spinbutton', { name: /^Camiones de/ })).not.toBeInTheDocument();
    expect(r.getByRole('spinbutton', { name: `Adelantar ${OTHER_PART} ${OTHER_DEST}` })).toBeInTheDocument();
  });
});

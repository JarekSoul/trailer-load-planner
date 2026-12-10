import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PackagingExceptionsPanel } from '@presentation/features/packaging/PackagingExceptionsPanel';
import { loadPackagingExceptions, saveGmCodeList } from '@presentation/gateway';

const codes = [
  { easCode: '1001171950', partCode: '26456296', lizhongCode: '10071-1775', destinationKey: 'GM SAN LUIS P', realDestination: 'SAN LUIS POTOSI', piecesPerTrailer: 1400 },
];
const orders = [{ partCode: '26456296', destinationName: 'SAN LUIS POTOSI', destinationId: 'slp', pieces: 2800 }];
const days = [{ iso: '2026-12-09', label: 'Hoy mié 9', orders }];

describe('Excepciones de empaque (pantalla)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    saveGmCodeList(codes as never);
  });

  it('lista un camión por cada 1,400 y deja capturar 42×30 con el faltante a la vista', async () => {
    render(<PackagingExceptionsPanel days={days} />);
    await userEvent.click(screen.getByText(/Excepciones de empaque/));
    expect(await screen.findAllByRole('button', { name: /Cambiar empaque/ })).toHaveLength(2);

    await userEvent.click((await screen.findAllByRole('button', { name: /Cambiar empaque/ }))[1]!);
    await userEvent.type(screen.getByLabelText('Tarimas renglón 1'), '42');
    await userEvent.type(screen.getByLabelText('Piezas por tarima renglón 1'), '30');
    expect(screen.getByText(/1,260 pzs · 42 tarimas/)).toBeInTheDocument();
    expect(screen.getByText(/faltan 140/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Guardar excepción' }));
    const saved = loadPackagingExceptions('2026-12-09');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ truckIndex: 1, partCode: '26456296', gmDestination: 'GM SAN LUIS P', splits: [{ pallets: 42, piecesPerPallet: 30 }] });
    expect(screen.getByText(/Excepción: 42×30/)).toBeInTheDocument();
  });

  it('acepta un segundo renglón y un botón para agregar más', async () => {
    render(<PackagingExceptionsPanel days={days} />);
    await userEvent.click(screen.getByText(/Excepciones de empaque/));
    await userEvent.click((await screen.findAllByRole('button', { name: /Cambiar empaque/ }))[0]!);
    await userEvent.type(screen.getByLabelText('Tarimas renglón 1'), '20');
    await userEvent.type(screen.getByLabelText('Piezas por tarima renglón 1'), '25');
    await userEvent.type(screen.getByLabelText('Tarimas renglón 2'), '22');
    await userEvent.type(screen.getByLabelText('Piezas por tarima renglón 2'), '30');
    await userEvent.click(screen.getByRole('button', { name: /Agregar renglón/ }));
    expect(screen.getByLabelText('Tarimas renglón 3')).toBeInTheDocument();
    expect(screen.getByText(/1,160 pzs · 42 tarimas/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar excepción' }));
    expect(loadPackagingExceptions('2026-12-09')[0]!.splits).toEqual([
      { pallets: 20, piecesPerPallet: 25 },
      { pallets: 22, piecesPerPallet: 30 },
    ]);
  });

  it('quitar la excepción regresa el camión al empaque normal', async () => {
    render(<PackagingExceptionsPanel days={days} />);
    await userEvent.click(screen.getByText(/Excepciones de empaque/));
    await userEvent.click((await screen.findAllByRole('button', { name: /Cambiar empaque/ }))[0]!);
    await userEvent.type(screen.getByLabelText('Tarimas renglón 1'), '42');
    await userEvent.type(screen.getByLabelText('Piezas por tarima renglón 1'), '30');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar excepción' }));
    await userEvent.click(screen.getByRole('button', { name: 'Quitar excepción' }));
    expect(loadPackagingExceptions('2026-12-09')).toEqual([]);
  });
});

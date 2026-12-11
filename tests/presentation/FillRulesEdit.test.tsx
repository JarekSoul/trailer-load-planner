import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { saveGmCodeList } from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { FillRulesPage } from '@presentation/pages/FillRulesPage';

const notes: Array<[string, string]> = [];

beforeEach(async () => {
  window.localStorage.clear();
  notes.length = 0;
  useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES, loaded: false });
  await useCatalogStore.getState().savePartRule({
    code: '26456296', description: '1001171950', color: '#059669',
    fillRule: { palletsPerFullTrailer: 56, piecesPerFullTrailer: 1400, stackable: false },
  });
});

const entry = (partCode: string, easCode: string, pallets?: number, pieces?: number) => ({
  easCode, partCode, lizhongCode: '', destinationKey: 'GM SILAO', realDestination: 'SILAO',
  palletsPerTrailer: pallets, piecesPerTrailer: pieces,
});

describe('Reglas de llenado: pzs/tarima editable y partes de la lista de códigos', () => {
  it('muestra las pzs/tarima y al editarlas recalcula las piezas por trailer sin tocar las tarimas', async () => {
    const user = userEvent.setup();
    render(<FillRulesPage onOpenExcelImport={() => {}} onNotify={() => {}} />);
    const ppp = await screen.findByLabelText('Piezas por tarima 26456296');
    expect(ppp).toHaveValue(25);
    await user.clear(ppp);
    await user.type(ppp, '30');
    await waitFor(() => expect(screen.getByLabelText('Piezas por trailer 26456296')).toHaveValue(1680));
    expect(screen.getByLabelText('Tarimas por trailer 26456296')).toHaveValue(56);
  });

  it('"Traer partes de la lista de códigos" agrega las que faltan con el código EAS como descripción', async () => {
    saveGmCodeList([entry('26456296', '1001171950', 56, 1400), entry('86798911', '1001182329', 32, 1024), entry('99999999', '1001999999')]);
    const user = userEvent.setup();
    render(<FillRulesPage onOpenExcelImport={() => {}} onNotify={(t, m) => notes.push([t, m])} />);
    await user.click(await screen.findByRole('button', { name: /Traer partes de la lista de códigos/ }));
    expect(await screen.findByLabelText('Descripción 86798911')).toHaveValue('1001182329');
    expect(screen.getByLabelText('Piezas por trailer 86798911')).toHaveValue(1024);
    expect(screen.queryByLabelText('Descripción 99999999')).not.toBeInTheDocument();
    expect(notes.at(-1)![1]).toMatch(/Se agregaron 1/);
    expect(notes.at(-1)![1]).toMatch(/99999999/);
  });
});

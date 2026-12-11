import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { App } from '../../src/App';
import { todayYYYYMMDD, upcomingPlanningDays } from '@infrastructure/edi/EdiCsvAdapter';

describe('Presentation UI — pantallas principales', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useCatalogStore.setState({
      parts: [],
      destinations: [],
      trailerTypes: DEFAULT_TRAILER_TYPES,
      loaded: false,
    });
    usePlanStore.setState({
      plan: null,
      extraTrucksNeeded: 0,
      history: [],
      future: [],
    });
  });

  it('Reglas de llenado: recalcula piezas por tarima al editar tarimas por trailer', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Reglas de llenado' }));

    const palletsInput = await screen.findByLabelText('Tarimas por trailer NP-4471');
    await user.clear(palletsInput);
    await user.type(palletsInput, '20');

    // 13,000 / 20 = 650 piezas por tarima
    await waitFor(() => {
      expect(screen.getByLabelText('Piezas por tarima NP-4471')).toHaveValue(650);
    });
  });

  it('Plan del día: al presionar Acomodar en automático muestra N camiones', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));
    await user.click(await screen.findByRole('button', { name: /Acomodar en automático/i }));

    await waitFor(() => {
      expect(screen.getByText('Camión 1')).toBeInTheDocument();
      expect(screen.getByText('Camión 2')).toBeInTheDocument();
    });
  });

  it('Plan del día: muestra consecutivos de Hoy siguiendo al día anterior guardado', async () => {
    const user = userEvent.setup();
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const yIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    window.localStorage.setItem(
      'tlp_gm_plan_history_v1',
      JSON.stringify({
        [yIso]: {
          date: yIso,
          startCounters: { GMS: 23, GMP: 32, GMM: 35, GMU: 1 },
          usedCounters: { GMS: 1, GMP: 1, GMM: 1, GMU: 0 },
          rows: [],
          manual: false,
          downloadedAt: new Date().toISOString(),
          downloads: 1,
        },
      }),
    );
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Plan del día' }));

    expect(await screen.findByLabelText('Hoy GMS')).toHaveValue(24);
    expect(screen.getByLabelText('Hoy GMP')).toHaveValue(33);
    expect(screen.getByLabelText('Hoy GMM')).toHaveValue(36);
    const nextYmd = upcomingPlanningDays(todayYYYYMMDD())[0]!.date;
    const nextTitle = new Date(
      `${nextYmd.slice(0, 4)}-${nextYmd.slice(4, 6)}-${nextYmd.slice(6, 8)}T12:00:00`,
    ).toLocaleDateString('es-MX', { weekday: 'long' });
    const nextLabel = `${nextTitle.charAt(0).toUpperCase()}${nextTitle.slice(1)} GMS`;
    expect(screen.getByLabelText(nextLabel)).toHaveValue(24);

    // Editar a mano Hoy lo fija y queda guardado
    const gms = screen.getByLabelText('Hoy GMS');
    await user.clear(gms);
    await user.type(gms, '40');
    expect(screen.getByLabelText('Hoy GMS')).toHaveValue(40);
    expect(screen.getByText('Fijado a mano')).toBeInTheDocument();
  });

  it('Resumen del día: muestra el plan guardado de hoy agrupado por destino', async () => {
    const user = userEvent.setup();
    const d = new Date();
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    window.localStorage.setItem(
      'tlp_gm_plan_history_v1',
      JSON.stringify({
        [iso]: {
          date: iso,
          startCounters: { GMS: 24, GMP: 1, GMM: 1, GMU: 1 },
          usedCounters: { GMS: 1, GMP: 0, GMM: 0, GMU: 0 },
          rows: [
            {
              sn: 1,
              customer: 'GMM',
              easCustomerCode: 'PT000118',
              easCode: 'EAS-1',
              partCode: 'NP-77',
              lizhongCode: 'LZ-1',
              pieces: 1200,
              deliveryDate: '',
              trailerQty: 1,
              gmDestination: 'GM SILAO',
              invoiceNo: 'GMS261124',
              truckGroupKey: 'SILAO#0',
            },
          ],
          manual: false,
          downloadedAt: new Date().toISOString(),
          downloads: 1,
        },
      }),
    );
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Resumen del día' }));

    expect((await screen.findAllByText('NP-77')).length).toBeGreaterThan(0);
    expect(screen.getByText(/Faltan precio, KG/)).toBeInTheDocument();
    expect(screen.getAllByText('GMS261124').length).toBeGreaterThan(0);
    expect(screen.getByText(/Código destino: GM SILAO/)).toBeInTheDocument();
  });

  it('Reglas de llenado: permite eliminar una fila completa de número de parte', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Reglas de llenado' }));

    const deleteBtn = await screen.findByRole('button', { name: 'Eliminar NP-5590' });
    await user.click(deleteBtn);

    await waitFor(() => {
      expect(screen.queryByLabelText('Tarimas por trailer NP-5590')).not.toBeInTheDocument();
    });
  });

  it('Reglas de llenado: permite agregar, editar y eliminar destinos', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Reglas de llenado' }));

    // Agregar destino
    await user.type(await screen.findByLabelText('Nuevo nombre destino'), 'Silao');
    await user.click(screen.getByRole('button', { name: /Agregar destino/i }));

    const nameInput = await screen.findByLabelText('Nombre destino silao');
    expect(nameInput).toHaveValue('Silao');

    // Editar destino
    await user.clear(nameInput);
    await user.type(nameInput, 'GM Silao');
    await user.click(screen.getByRole('button', { name: 'Guardar destino silao' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Nombre destino silao')).toHaveValue('GM Silao');
    });

    // Eliminar destino
    await user.click(screen.getByRole('button', { name: 'Eliminar destino silao' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Nombre destino silao')).not.toBeInTheDocument();
    });
  });
});

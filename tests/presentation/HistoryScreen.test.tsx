import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_TRAILER_TYPES } from '@domain/entities';
import {
  AUDIT_STORAGE_KEY,
  cancelAllWriters,
  clearStorageErrors,
  flushAllWriters,
  loadAuditLog,
  recordChange,
  resetAutoSnapshotCounter,
  safeSetItem,
  type EdiOrder,
} from '@infrastructure/index';
import { useCatalogStore } from '@presentation/stores/useCatalogStore';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { App } from '../../src/App';

const WED = '20261202';
const o = (pieces: number): EdiOrder => ({ partCode: '26456296', destinationName: 'GM SAN LUIS P', destinationId: '', pieces });

const ediInput = (pieces: number) => ({
  todayIso: '2026-11-30',
  dailyOrders: [],
  todayOrders: [],
  tomorrowOrders: [],
  originalTodayOrders: [],
  upcomingDays: [],
  loadedFor: '20261130',
  demandByDate: { [WED]: [o(pieces)] },
  fileNames: [`edi-${pieces}.csv`],
  advancedPieces: 0,
});

let blobs: Blob[] = [];

async function blobText(blob: Blob): Promise<string> {
  return new TextDecoder().decode(await blob.arrayBuffer());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0, 0));
  window.localStorage.clear();
  cancelAllWriters();
  clearStorageErrors();
  resetAutoSnapshotCounter();
  blobs = [];
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn((b: Blob) => {
        blobs.push(b);
        return 'blob:x';
      }),
      revokeObjectURL: vi.fn(),
    }),
  );
  useCatalogStore.setState({ parts: [], destinations: [], trailerTypes: DEFAULT_TRAILER_TYPES, loaded: false });
  usePlanStore.setState({ ediDemandByDate: {}, plan: null, history: [], future: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearStorageErrors();
});

async function openHistory() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Historial' }));
  // La pantalla se descarga al abrirla (carga diferida): se espera a que aparezca.
  await screen.findByText(/Uso de almacenamiento/);
  return user;
}

describe('aviso de almacenamiento lleno', () => {
  it('si un guardado falla por cuota aparece un aviso persistente con "Descargar respaldo"', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('button', { name: 'Historial' });
    expect(screen.queryByText(/No se pudo guardar/)).not.toBeInTheDocument();

    const realSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === 'tlp.planState') {
        const err = new Error('lleno');
        err.name = 'QuotaExceededError';
        throw err;
      }
      realSet.call(this, key, value);
    });
    act(() => {
      usePlanStore.setState({ truckCount: 4 });
      flushAllWriters();
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo guardar (almacenamiento lleno)');
    await user.click(within(alert).getByRole('button', { name: 'Descargar respaldo' }));
    expect(blobs).toHaveLength(1);
    const backup = JSON.parse(await blobText(blobs[0]!));
    expect(backup.format).toBe('tlp-respaldo');

    // al volver a guardar bien, el aviso se va
    vi.restoreAllMocks();
    act(() => {
      safeSetItem('tlp.planState', '{}');
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('pantalla Historial', () => {
  it('lista la memoria con filtros por origen y texto, y muestra el uso de almacenamiento', async () => {
    recordChange({ origin: 'planeador', action: 'TRUCK_COUNT_CHANGED', summary: 'Camiones SLP MIÉ 2: 0 → 1', day: WED });
    recordChange({ origin: 'plan-diario', action: 'BOARD_PALLET_MOVED', summary: 'Tarima 26456296 (100 pzs): T1 → Sin asignar' });
    window.localStorage.setItem(
      AUDIT_STORAGE_KEY,
      JSON.stringify([
        ...JSON.parse(window.localStorage.getItem(AUDIT_STORAGE_KEY)!),
        { id: 'viejo', timestamp: '2026-11-01T10:00:00.000Z', action: 'EDI_UPLOADED', summary: 'EDI viejo de noviembre' },
      ]),
    );
    const user = await openHistory();

    expect(screen.getByText(/Uso de almacenamiento/)).toBeInTheDocument();
    expect(screen.getByText('Camiones SLP MIÉ 2: 0 → 1')).toBeInTheDocument();
    expect(screen.getByText('EDI viejo de noviembre')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Origen'), 'edi');
    expect(screen.getByText('EDI viejo de noviembre')).toBeInTheDocument();
    expect(screen.queryByText('Camiones SLP MIÉ 2: 0 → 1')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Origen'), '');
    await user.type(screen.getByLabelText('Buscar'), 'tarima');
    expect(screen.getByText('Tarima 26456296 (100 pzs): T1 → Sin asignar')).toBeInTheDocument();
    expect(screen.queryByText('EDI viejo de noviembre')).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('Buscar'));
    await user.type(screen.getByLabelText('Día'), '2026-12-02');
    expect(screen.getByText('Camiones SLP MIÉ 2: 0 → 1')).toBeInTheDocument();
    expect(screen.queryByText('Tarima 26456296 (100 pzs): T1 → Sin asignar')).not.toBeInTheDocument();
  });

  it('"Restaurar a este punto" (con confirmación) revierte el estado y deja la memoria', async () => {
    usePlanStore.getState().applyEdi(ediInput(1400)); // foto antes: sin EDI
    usePlanStore.getState().applyEdi(ediInput(600)); // foto antes: EDI de 1400
    expect(usePlanStore.getState().ediDemandByDate).toEqual({ [WED]: [o(600)] });
    const before = loadAuditLog().length;
    const user = await openHistory();

    const entry = screen.getByText(/edi-600\.csv/).closest('li')!;
    expect(within(entry).getByText(/Cambios de demanda/)).toBeInTheDocument();
    await user.click(within(entry).getByRole('button', { name: /Restaurar a este punto/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('¿Restaurar a este punto?');
    await user.click(within(dialog).getByRole('button', { name: 'Restaurar' }));

    expect(usePlanStore.getState().ediDemandByDate).toEqual({ [WED]: [o(1400)] });
    const log = loadAuditLog();
    expect(log).toHaveLength(before + 1);
    expect(log[0]!.action).toBe('SNAPSHOT_RESTORED');
    expect(await screen.findByText(/^Restaurado a /)).toBeInTheDocument();
  });

  it('descargar respaldo y restaurarlo desde archivo (con confirmación)', async () => {
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(1400)] });
    flushAllWriters();
    window.localStorage.setItem('tlp_catalog_parts_v1', '[]');
    const user = await openHistory();

    await user.click(screen.getByRole('button', { name: 'Descargar respaldo' }));
    expect(blobs).toHaveLength(1);
    const text = await blobText(blobs[0]!);
    const backup = JSON.parse(text);
    expect(Object.keys(backup.keys)).toEqual(expect.arrayContaining(['tlp.planState', 'tlp_catalog_parts_v1']));
    expect(loadAuditLog()[0]!.action).toBe('BACKUP_DOWNLOADED');

    act(() => {
      usePlanStore.getState().setEdiDemandByDate({});
    });
    const file = new File([text], 'respaldo.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Restaurar respaldo'), file);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('respaldo.json');
    await user.click(within(dialog).getByRole('button', { name: 'Restaurar' }));

    await vi.waitFor(() => expect(usePlanStore.getState().ediDemandByDate).toEqual({ [WED]: [o(1400)] }));
    expect(loadAuditLog()[0]!.action).toBe('BACKUP_RESTORED');
  });

  it('un archivo que no es respaldo muestra error y no cambia nada', async () => {
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(5)] });
    const user = await openHistory();
    await user.upload(screen.getByLabelText('Restaurar respaldo'), new File(['{x'], 'malo.json', { type: 'application/json' }));
    expect(await screen.findByText(/no es un respaldo válido/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(usePlanStore.getState().ediDemandByDate).toEqual({ [WED]: [o(5)] });
  });
});

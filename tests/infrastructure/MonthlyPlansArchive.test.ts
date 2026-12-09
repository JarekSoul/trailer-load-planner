import { beforeEach, describe, expect, it } from 'vitest';
import { read } from 'xlsx';
import { runMonthlyBackup, type BackupDirHandle, type HandleStore } from '@infrastructure/storage/AutoBackup';
import {
  loadArchivedMonths,
  loadGmPlanHistory,
  pendingArchiveMonths,
  saveDownloadedGmPlan,
} from '@infrastructure/storage/GmPlanHistoryRepository';

const row = (sn: number, date: string) => ({
  sn,
  customer: 'GMM' as const,
  easCustomerCode: 'PT000118' as const,
  easCode: 'E1',
  partCode: `P${sn}`,
  lizhongCode: 'L1',
  pieces: 100,
  deliveryDate: date,
  trailerQty: 1 as const,
  gmDestination: 'GM',
  invoiceNo: `GMS${sn}`,
  truckGroupKey: 'k',
});
const C = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };

function fakeFolder() {
  const files = new Map<string, string | Uint8Array>();
  const handle: BackupDirHandle = {
    name: 'Respaldo',
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    getFileHandle: async (name) => ({
      createWritable: async () => {
        let data: string | Uint8Array = '';
        return {
          write: async (d: string | Uint8Array) => {
            data = d;
          },
          close: async () => {
            files.set(name, data);
          },
        };
      },
    }),
  };
  const store: HandleStore = { get: async () => handle, set: async () => undefined };
  return { files, store };
}

const DEC = new Date(2026, 11, 2, 9, 0);
const NOV_PLANS = ['2026-11-03', '2026-11-04', '2026-11-05'];

beforeEach(() => {
  window.localStorage.clear();
  const nov = new Date(2026, 10, 30);
  NOV_PLANS.forEach((d, i) => saveDownloadedGmPlan(d, C, { ...C, GMS: 2 + i }, [row(1, d), row(2, d)], nov));
});

describe('historial completo del mes y Excel mensual', () => {
  it('guarda más de 14 días del mismo mes sin borrar ninguno', () => {
    window.localStorage.clear();
    const now = new Date(2026, 11, 31);
    for (let d = 1; d <= 31; d++) {
      const date = `2026-12-${String(d).padStart(2, '0')}`;
      saveDownloadedGmPlan(date, C, C, [row(1, date)], now);
    }
    expect(Object.keys(loadGmPlanHistory())).toHaveLength(31);
  });

  it('al abrir en el mes siguiente escribe el Excel con una hoja por día y marca el mes', async () => {
    expect(pendingArchiveMonths(DEC)).toEqual(['2026-11']);
    const { files, store } = fakeFolder();
    const r = await runMonthlyBackup({ now: DEC, store });
    expect(r.status).toBe('ok');
    expect(r.planFiles).toEqual(['planes_diarios_2026-11.xlsx']);
    const wb = read(files.get('planes_diarios_2026-11.xlsx') as Uint8Array, { type: 'array' });
    expect(wb.SheetNames).toEqual(NOV_PLANS);
    expect(loadArchivedMonths()).toEqual(['2026-11']);
    expect(pendingArchiveMonths(DEC)).toEqual([]);
  });

  it('si el respaldo del mes ya estaba hecho pero falta el Excel, lo escribe igual', async () => {
    const { files, store } = fakeFolder();
    await runMonthlyBackup({ now: new Date(2026, 10, 30), store }); // respaldo JSON de noviembre
    files.clear();
    const r = await runMonthlyBackup({ now: new Date(2026, 11, 1), store });
    expect(r.planFiles).toEqual(['planes_diarios_2026-11.xlsx']);
  });

  it('sin carpeta elegida no marca nada como respaldado', async () => {
    const r = await runMonthlyBackup({ now: DEC, store: { get: async () => null, set: async () => undefined } });
    expect(r.status).toBe('no-folder');
    expect(loadArchivedMonths()).toEqual([]);
  });

  it('un mes respaldado ya no se vuelve a escribir', async () => {
    const { files, store } = fakeFolder();
    await runMonthlyBackup({ now: DEC, store });
    files.clear();
    const r = await runMonthlyBackup({ now: DEC, store, force: true });
    expect(r.planFiles).toBeUndefined();
    expect(files.has('planes_diarios_2026-11.xlsx')).toBe(false);
  });

  it('si se vuelve a guardar un plan de un mes ya respaldado, ese mes vuelve a quedar pendiente', async () => {
    const { store } = fakeFolder();
    await runMonthlyBackup({ now: DEC, store });
    expect(pendingArchiveMonths(DEC)).toEqual([]);
    saveDownloadedGmPlan('2026-11-04', C, { ...C, GMS: 9 }, [row(1, '2026-11-04')], DEC);
    expect(loadArchivedMonths()).toEqual([]);
    expect(pendingArchiveMonths(DEC)).toEqual(['2026-11']);
    expect(Object.keys(loadGmPlanHistory())).toContain('2026-11-04');
  });

  it('si falla escribir el Excel avisa y el mes se reintenta', async () => {
    const { store } = fakeFolder();
    const bad: HandleStore = {
      get: async () => {
        const h = await store.get();
        return { ...h!, getFileHandle: async (name: string) => { if (name.endsWith('.xlsx')) throw new Error('disco lleno'); return h!.getFileHandle(name, { create: true }); } };
      },
      set: async () => undefined,
    };
    const r = await runMonthlyBackup({ now: DEC, store: bad });
    expect(r.status).toBe('ok');
    expect(r.message).toContain('Excel');
    expect(loadArchivedMonths()).toEqual([]);
  });
});

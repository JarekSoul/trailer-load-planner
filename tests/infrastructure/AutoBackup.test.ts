/**
 * Fase 1 — respaldo automático mensual a carpeta (carpeta falsa en memoria).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AUTO_BACKUP_META_KEY,
  loadAutoBackupMeta,
  monthKey,
  monthlyBackupFileName,
  needsMonthlyBackup,
  runMonthlyBackup,
  type BackupDirHandle,
  type HandleStore,
} from '@infrastructure/storage/AutoBackup';
import { parseBackupText } from '@infrastructure/storage/ChangeMemory';

function fakeFolder(perm: 'granted' | 'prompt' | 'denied' = 'granted') {
  const files = new Map<string, string>();
  let permission = perm;
  const handle: BackupDirHandle = {
    name: 'Respaldo',
    queryPermission: async () => permission,
    requestPermission: async () => {
      if (permission === 'prompt') permission = 'granted';
      return permission;
    },
    getFileHandle: async (name) => ({
      createWritable: async () => {
        let buf = '';
        return {
          write: async (d: string) => {
            buf += d;
          },
          close: async () => {
            files.set(name, buf);
          },
        };
      },
    }),
  };
  const store: HandleStore = { get: async () => handle, set: async () => undefined };
  return { files, handle, store };
}
const emptyStore: HandleStore = { get: async () => null, set: async () => undefined };

const DEC = new Date(2026, 11, 9, 10, 30);
const JAN = new Date(2027, 0, 4, 8, 0);

beforeEach(() => window.localStorage.clear());

describe('respaldo mensual a carpeta', () => {
  it('nombres y meses', () => {
    expect(monthKey(DEC)).toBe('2026-12');
    expect(monthlyBackupFileName(JAN)).toBe('respaldo_planeador_mensual_2027-01.json');
    expect(needsMonthlyBackup(null, DEC)).toBe(true);
    expect(needsMonthlyBackup({ lastMonth: '2026-12', lastAt: '', lastFile: '', folderName: '' }, DEC)).toBe(false);
    expect(needsMonthlyBackup({ lastMonth: '2026-12', lastAt: '', lastFile: '', folderName: '' }, JAN)).toBe(true);
  });

  it('sin carpeta elegida: no hace nada y lo dice', async () => {
    expect((await runMonthlyBackup({ now: DEC, store: emptyStore })).status).toBe('no-folder');
    expect(loadAutoBackupMeta()).toBeNull();
  });

  it('con carpeta y permiso: escribe un respaldo que Restaurar sí entiende, y lo anota', async () => {
    window.localStorage.setItem('tlp_label_ship_time_v1', JSON.stringify({ 'GM RAMOS': '0930' }));
    const f = fakeFolder();
    const r = await runMonthlyBackup({ now: DEC, store: f.store });
    expect(r).toEqual({ status: 'ok', fileName: 'respaldo_planeador_mensual_2026-12.json' });
    const saved = parseBackupText(f.files.get('respaldo_planeador_mensual_2026-12.json')!);
    expect(saved.keys['tlp_label_ship_time_v1']).toContain('0930');
    expect(loadAutoBackupMeta()).toMatchObject({ lastMonth: '2026-12', folderName: 'Respaldo' });
    expect(window.localStorage.getItem(AUTO_BACKUP_META_KEY)).toBeTruthy();
  });

  it('el mismo mes no repite; el mes siguiente sí', async () => {
    const f = fakeFolder();
    expect((await runMonthlyBackup({ now: DEC, store: f.store })).status).toBe('ok');
    expect((await runMonthlyBackup({ now: new Date(2026, 11, 20), store: f.store })).status).toBe('up-to-date');
    expect(f.files.size).toBe(1);
    expect((await runMonthlyBackup({ now: JAN, store: f.store })).status).toBe('ok');
    expect([...f.files.keys()].sort()).toEqual([
      'respaldo_planeador_mensual_2026-12.json',
      'respaldo_planeador_mensual_2027-01.json',
    ]);
  });

  it('"Respaldar ahora" (force) sobrescribe el del mes', async () => {
    const f = fakeFolder();
    await runMonthlyBackup({ now: DEC, store: f.store });
    window.localStorage.setItem('tlp_label_ship_time_v1', '{"X":"1"}');
    expect((await runMonthlyBackup({ now: DEC, store: f.store, force: true })).status).toBe('ok');
    expect(f.files.size).toBe(1);
    expect(parseBackupText(f.files.get('respaldo_planeador_mensual_2026-12.json')!).keys['tlp_label_ship_time_v1']).toBe('{"X":"1"}');
  });

  it('permiso pendiente: avisa y no escribe; con clic del usuario (askPermission) sí', async () => {
    const f = fakeFolder('prompt');
    expect((await runMonthlyBackup({ now: DEC, store: f.store })).status).toBe('needs-permission');
    expect(f.files.size).toBe(0);
    expect(loadAutoBackupMeta()).toBeNull();
    expect((await runMonthlyBackup({ now: DEC, store: f.store, askPermission: true })).status).toBe('ok');
    expect(f.files.size).toBe(1);
  });

  it('permiso negado: sigue pidiendo permiso, nunca truena', async () => {
    const f = fakeFolder('denied');
    expect((await runMonthlyBackup({ now: DEC, store: f.store, askPermission: true })).status).toBe('needs-permission');
  });

  it('si la carpeta falla al escribir: estado error, sin marcar el mes como hecho', async () => {
    const f = fakeFolder();
    f.handle.getFileHandle = async () => {
      throw new Error('disco lleno');
    };
    const r = await runMonthlyBackup({ now: DEC, store: f.store });
    expect(r).toEqual({ status: 'error', message: 'disco lleno' });
    expect(loadAutoBackupMeta()).toBeNull();
  });
});

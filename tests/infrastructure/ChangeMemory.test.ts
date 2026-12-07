import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendAuditLog,
  AUDIT_STORAGE_KEY,
  CHANGE_LOG_MAX,
  loadAuditLog,
  originOf,
  type AuditLogEntry,
} from '@infrastructure/storage/AuditLogRepository';
import {
  AUTO_SNAPSHOT_EVERY,
  buildBackup,
  parseBackupText,
  recordChange,
  resetAutoSnapshotCounter,
  restoreBackup,
  restoreSnapshot,
} from '@infrastructure/storage/ChangeMemory';
import {
  captureWorkState,
  listSnapshots,
  SNAPSHOT_BUDGET_CHARS,
  SNAPSHOT_MAX,
  SNAPSHOTS_KEY,
  takeSnapshot,
} from '@infrastructure/storage/SnapshotRepository';
import {
  cancelAllWriters,
  PLAN_STATE_KEY,
  readVersioned,
  registerRehydrator,
  WEEKLY_UI_KEY,
  writeVersioned,
} from '@infrastructure/storage/WorkStatePersistence';

beforeEach(() => {
  window.localStorage.clear();
  cancelAllWriters();
  resetAutoSnapshotCounter();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const oldEntry = (i: number): AuditLogEntry => ({
  id: `old-${i}`,
  timestamp: new Date(2026, 10, 1, 8, 0, i).toISOString(),
  action: 'EDI_UPLOADED',
  summary: `EDI viejo ${i}`,
});

describe('memoria de cambios (AuditLogRepository extendido)', () => {
  it('no pierde las entradas viejas del audit log y les infiere el origen', () => {
    window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify([oldEntry(1), oldEntry(0)]));
    recordChange({ origin: 'planeador', action: 'TRUCK_COUNT_CHANGED', summary: 'Camiones SLP mié: 1 → 2', before: 1, after: 2 });
    const log = loadAuditLog();
    expect(log.map((e) => e.id).slice(1)).toEqual(['old-1', 'old-0']);
    expect(log[0]).toMatchObject({ origin: 'planeador', action: 'TRUCK_COUNT_CHANGED', before: 1, after: 2 });
    expect(originOf(log[1]!)).toBe('edi');
  });

  it('guarda hasta 5,000 entradas y rota las más viejas (ya no 500)', () => {
    expect(CHANGE_LOG_MAX).toBe(5000);
    const many = Array.from({ length: CHANGE_LOG_MAX }, (_, i) => oldEntry(CHANGE_LOG_MAX - i));
    window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(many));
    appendAuditLog('PLAN_EXPORTED', 'Exportado');
    const log = loadAuditLog();
    expect(log).toHaveLength(CHANGE_LOG_MAX);
    expect(log[0]!.summary).toBe('Exportado');
    expect(log.at(-1)!.id).toBe('old-2'); // la más vieja (old-1) salió
  });

  it('mergeKey junta cambios seguidos del mismo control (conserva el "antes" original)', () => {
    recordChange({ origin: 'plan-diario', action: 'BOARD_SETTINGS_CHANGED', summary: 'Camiones: 2 → 3', before: 2, after: 3, mergeKey: 'trucks' });
    recordChange({ origin: 'plan-diario', action: 'BOARD_SETTINGS_CHANGED', summary: 'Camiones: 3 → 4', before: 3, after: 4, mergeKey: 'trucks' });
    const log = loadAuditLog();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ before: 2, after: 4, summary: 'Camiones: 2 → 4' });
  });

  it(`cada ${AUTO_SNAPSHOT_EVERY} acciones toma un snapshot automático y lo liga a la entrada`, () => {
    for (let i = 0; i < AUTO_SNAPSHOT_EVERY; i++) {
      recordChange({ origin: 'planeador', action: 'LOAD_MOVED', summary: `Movido ${i}` });
    }
    const log = loadAuditLog();
    expect(log[0]!.snapshotId).toBeTruthy();
    expect(log[0]!.snapshotWhen).toBe('después');
    expect(log.slice(1).every((e) => !e.snapshotId)).toBe(true);
    expect(listSnapshots()).toHaveLength(1);
  });
});

describe('snapshots ligeros', () => {
  const seedWork = (truckCount: number) => {
    writeVersioned(PLAN_STATE_KEY, 1, { truckCount, history: [{ big: 'x' }], future: [] });
    writeVersioned(WEEKLY_UI_KEY, 1, { weekKey: '2026-11-30', view: 'today', history: [{ a: 1 }], future: [] });
    window.localStorage.setItem('tlp.weeklyPlan.2026-11-30', JSON.stringify({ version: 1, trucks: truckCount }));
  };

  it('captura solo el estado de trabajo, sin pilas de deshacer', () => {
    seedWork(3);
    window.localStorage.setItem('tlp_doc_tmpl_v2_x', 'BASE64-ENORME');
    const state = captureWorkState();
    expect(Object.keys(state).sort()).toEqual([PLAN_STATE_KEY, WEEKLY_UI_KEY, 'tlp.weeklyPlan.2026-11-30'].sort());
    expect(JSON.parse(state[PLAN_STATE_KEY]!).data).toEqual({ truckCount: 3, history: [], future: [] });
    expect(JSON.parse(state[WEEKLY_UI_KEY]!).data.history).toEqual([]);
  });

  it(`máximo ${SNAPSHOT_MAX}, rotando los más viejos`, () => {
    seedWork(1);
    for (let i = 0; i < SNAPSHOT_MAX + 3; i++) takeSnapshot(`punto ${i}`);
    const snaps = listSnapshots();
    expect(snaps).toHaveLength(SNAPSHOT_MAX);
    expect(snaps[0]!.reason).toBe(`punto ${SNAPSHOT_MAX + 2}`);
    expect(snaps.at(-1)!.reason).toBe('punto 3');
  });

  it('las fotos no pasan de su presupuesto de espacio (no se comen el storage)', () => {
    writeVersioned(PLAN_STATE_KEY, 1, { blob: 'x'.repeat(SNAPSHOT_BUDGET_CHARS / 4), history: [], future: [] });
    for (let i = 0; i < 10; i++) takeSnapshot(`grande ${i}`);
    const raw = window.localStorage.getItem(SNAPSHOTS_KEY)!;
    expect(raw.length).toBeLessThanOrEqual(SNAPSHOT_BUDGET_CHARS);
    expect(listSnapshots()[0]!.reason).toBe('grande 9');
    expect(listSnapshots().length).toBeGreaterThanOrEqual(2);
  });

  it('si no cabe por cuota, suelta snapshots viejos hasta que quepa', () => {
    seedWork(1);
    for (let i = 0; i < 6; i++) takeSnapshot(`punto ${i}`);
    const realSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === SNAPSHOTS_KEY && JSON.parse(value).data.length > 3) {
        const err = new Error('lleno');
        err.name = 'QuotaExceededError';
        throw err;
      }
      realSet.call(this, key, value);
    });
    expect(takeSnapshot('nuevo')).toBeTruthy();
    const snaps = listSnapshots();
    expect(snaps.length).toBeLessThanOrEqual(3);
    expect(snaps[0]!.reason).toBe('nuevo');
  });

  it('restaurar revierte el estado, rehidrata, deja snapshot previo y una entrada nueva; no borra la memoria', () => {
    seedWork(2);
    const id = takeSnapshot('Antes de cargar EDI')!;
    recordChange({ origin: 'edi', action: 'EDI_UPLOADED', summary: 'EDI cargado', snapshotId: id, snapshotWhen: 'antes' });
    seedWork(7);
    window.localStorage.setItem('tlp.weeklyPlan.2026-12-07', JSON.stringify({ version: 1, trucks: 9 }));
    const rehydrate = vi.fn();
    const unregister = registerRehydrator('prueba', rehydrate);

    expect(restoreSnapshot(id)).toBe(true);

    expect(readVersioned<{ truckCount: number }>(PLAN_STATE_KEY, 1)!.truckCount).toBe(2);
    expect(window.localStorage.getItem('tlp.weeklyPlan.2026-12-07')).toBeNull();
    expect(rehydrate).toHaveBeenCalledTimes(1);
    const log = loadAuditLog();
    expect(log[0]).toMatchObject({ origin: 'respaldo', action: 'SNAPSHOT_RESTORED' });
    expect(log[0]!.summary).toMatch(/^Restaurado a /);
    expect(log[1]!.summary).toBe('EDI cargado');
    // el estado previo (7) quedó guardado en un snapshot nuevo
    const pre = listSnapshots().find((s) => s.id === log[0]!.snapshotId)!;
    expect(JSON.parse(pre.state[PLAN_STATE_KEY]!).data.truckCount).toBe(7);
    unregister();
  });

  it('restaurar un snapshot que no existe no cambia nada', () => {
    seedWork(2);
    expect(restoreSnapshot('no-existe')).toBe(false);
    expect(readVersioned<{ truckCount: number }>(PLAN_STATE_KEY, 1)!.truckCount).toBe(2);
  });
});

describe('respaldo manual', () => {
  it('descarga TODAS las claves tlp_* y tlp.* (y nada más)', () => {
    window.localStorage.setItem('tlp_catalog_parts_v1', '[1]');
    window.localStorage.setItem('tlp.weeklyPlan.2026-11-30', '{"version":1}');
    window.localStorage.setItem(AUDIT_STORAGE_KEY, '[]');
    window.localStorage.setItem('otra-app', 'no');
    const backup = buildBackup();
    expect(backup.format).toBe('tlp-respaldo');
    expect(backup.version).toBe(1);
    expect(Object.keys(backup.keys).sort()).toEqual([AUDIT_STORAGE_KEY, 'tlp.weeklyPlan.2026-11-30', 'tlp_catalog_parts_v1'].sort());
  });

  it('restaurar escribe todas las claves, guarda snapshot del estado actual, junta la memoria y deja entrada', () => {
    writeVersioned(PLAN_STATE_KEY, 1, { truckCount: 1, history: [], future: [] });
    window.localStorage.setItem('tlp_catalog_parts_v1', '["viejo"]');
    window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify([oldEntry(1)]));
    const backup = buildBackup();

    writeVersioned(PLAN_STATE_KEY, 1, { truckCount: 5, history: [], future: [] });
    window.localStorage.setItem('tlp_catalog_parts_v1', '["nuevo"]');
    recordChange({ origin: 'planeador', action: 'LOAD_MOVED', summary: 'movida después del respaldo' });
    const rehydrate = vi.fn();
    const unregister = registerRehydrator('prueba', rehydrate);

    const parsed = parseBackupText(JSON.stringify(backup));
    const res = restoreBackup(parsed);

    expect(res.keys).toBeGreaterThan(0);
    expect(readVersioned<{ truckCount: number }>(PLAN_STATE_KEY, 1)!.truckCount).toBe(1);
    expect(window.localStorage.getItem('tlp_catalog_parts_v1')).toBe('["viejo"]');
    expect(rehydrate).toHaveBeenCalled();
    const log = loadAuditLog();
    expect(log[0]).toMatchObject({ origin: 'respaldo', action: 'BACKUP_RESTORED' });
    // la memoria no se pierde: está lo de después del respaldo y lo viejo
    expect(log.map((e) => e.summary)).toEqual(expect.arrayContaining(['movida después del respaldo', 'EDI viejo 1']));
    const pre = listSnapshots().find((s) => s.id === log[0]!.snapshotId)!;
    expect(JSON.parse(pre.state[PLAN_STATE_KEY]!).data.truckCount).toBe(5);
    unregister();
  });

  it('archivo inválido → error en español', () => {
    expect(() => parseBackupText('{no json')).toThrow('El archivo no es un respaldo válido');
    expect(() => parseBackupText(JSON.stringify({ format: 'otro', keys: {} }))).toThrow('El archivo no es un respaldo válido');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelAllWriters,
  createDebouncedWriter,
  flushAllWriters,
  getStorageErrors,
  installFlushOnExit,
  isHydrating,
  readVersioned,
  registerRehydrator,
  rehydrateAll,
  safeSetItem,
  storageUsage,
  subscribeStorageErrors,
  writeVersioned,
} from '@infrastructure/storage/WorkStatePersistence';

function quotaError(): Error {
  const err = new Error('The quota has been exceeded.');
  err.name = 'QuotaExceededError';
  return err;
}

beforeEach(() => {
  window.localStorage.clear();
  cancelAllWriters();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('safeSetItem y errores de cuota', () => {
  it('si setItem falla por cuota no truena: regresa false, guarda el error y avisa', () => {
    const listener = vi.fn();
    const unsub = subscribeStorageErrors(listener);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    expect(safeSetItem('tlp.prueba', 'x')).toBe(false);
    expect(getStorageErrors()).toEqual([expect.objectContaining({ key: 'tlp.prueba', kind: 'quota' })]);
    expect(listener).toHaveBeenCalledWith([expect.objectContaining({ key: 'tlp.prueba', kind: 'quota' })]);
    vi.restoreAllMocks();
    // Al volver a guardar bien esa clave, el aviso de esa clave se quita
    expect(safeSetItem('tlp.prueba', 'x')).toBe(true);
    expect(getStorageErrors()).toEqual([]);
    unsub();
  });
});

describe('lectura/escritura versionada', () => {
  it('guarda {version, savedAt, data} y lee solo la misma versión', () => {
    expect(writeVersioned('tlp.algo', 1, { a: 1 })).toBe(true);
    const raw = JSON.parse(window.localStorage.getItem('tlp.algo')!);
    expect(raw).toMatchObject({ version: 1, data: { a: 1 } });
    expect(typeof raw.savedAt).toBe('string');
    expect(readVersioned('tlp.algo', 1)).toEqual({ a: 1 });
    expect(readVersioned('tlp.algo', 2)).toBeNull();
  });

  it('JSON corrupto o sin sobre → null (lectura defensiva)', () => {
    window.localStorage.setItem('tlp.algo', '{no es json');
    expect(readVersioned('tlp.algo', 1)).toBeNull();
    window.localStorage.setItem('tlp.algo', JSON.stringify([1, 2]));
    expect(readVersioned('tlp.algo', 1)).toBeNull();
  });
});

describe('escritura con debounce', () => {
  it('varias llamadas → una sola escritura tras el retraso; flushAllWriters escribe al momento', () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const writer = createDebouncedWriter(write, 200);
    writer.schedule();
    writer.schedule();
    writer.schedule();
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(1);

    writer.schedule();
    flushAllWriters();
    expect(write).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('beforeunload y visibilitychange (oculta) hacen flush', () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const writer = createDebouncedWriter(write, 1000);
    const uninstall = installFlushOnExit(window);

    writer.schedule();
    window.dispatchEvent(new Event('beforeunload'));
    expect(write).toHaveBeenCalledTimes(1);

    writer.schedule();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(write).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    uninstall();
  });

  it('cancelAllWriters descarta lo pendiente sin escribir', () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const writer = createDebouncedWriter(write, 100);
    writer.schedule();
    cancelAllWriters();
    vi.advanceTimersByTime(500);
    expect(write).not.toHaveBeenCalled();
  });
});

describe('rehidratación', () => {
  it('rehydrateAll corre cada rehidratador con la bandera isHydrating encendida', () => {
    const seen: boolean[] = [];
    const unregister = registerRehydrator('prueba', () => seen.push(isHydrating()));
    rehydrateAll();
    expect(seen).toEqual([true]);
    expect(isHydrating()).toBe(false);
    unregister();
  });
});

describe('uso de almacenamiento', () => {
  it('mide bytes por clave (UTF-16) y el total', () => {
    window.localStorage.setItem('tlp_a', '1234');
    window.localStorage.setItem('tlp.b', '12');
    const usage = storageUsage();
    expect(usage.totalBytes).toBe((5 + 4 + 5 + 2) * 2);
    expect(usage.keys[0]).toEqual({ key: 'tlp_a', bytes: 18 });
  });
});

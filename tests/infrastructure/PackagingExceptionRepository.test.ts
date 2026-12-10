import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadPackagingExceptions,
  removePackagingException,
  savePackagingException,
} from '@infrastructure/storage/PackagingExceptionRepository';
import { buildBackup } from '@infrastructure/storage/ChangeMemory';

const ex = (date: string, truckIndex = 0) => ({
  date,
  partCode: '26456296',
  gmDestination: 'GM SAN LUIS P',
  truckIndex,
  splits: [{ pallets: 42, piecesPerPallet: 30 }],
});

describe('PackagingExceptionRepository', () => {
  beforeEach(() => localStorage.clear());

  it('guarda y lee las excepciones de una fecha sin mezclar otras fechas', () => {
    savePackagingException(ex('2026-12-09'));
    savePackagingException(ex('2026-12-10'));
    expect(loadPackagingExceptions('2026-12-09')).toHaveLength(1);
    expect(loadPackagingExceptions('2026-12-09')[0]!.date).toBe('2026-12-09');
    expect(loadPackagingExceptions('2026-12-11')).toEqual([]);
  });

  it('guardar otra vez el mismo camión lo reemplaza; quitar la excepción lo regresa al estándar', () => {
    savePackagingException(ex('2026-12-09'));
    savePackagingException({ ...ex('2026-12-09'), splits: [{ pallets: 40, piecesPerPallet: 30 }] });
    expect(loadPackagingExceptions('2026-12-09')).toHaveLength(1);
    expect(loadPackagingExceptions('2026-12-09')[0]!.splits[0]!.pallets).toBe(40);
    removePackagingException('2026-12-09', '26456296', 'GM SAN LUIS P', 0);
    expect(loadPackagingExceptions('2026-12-09')).toEqual([]);
  });

  it('no guarda una excepción inválida', () => {
    expect(() => savePackagingException({ ...ex('2026-12-09'), splits: [] })).toThrow();
    expect(loadPackagingExceptions('2026-12-09')).toEqual([]);
  });

  it('entra en el respaldo (llave tlp_)', () => {
    savePackagingException(ex('2026-12-09'));
    expect(Object.keys(buildBackup().keys).some((k) => k.includes('packaging'))).toBe(true);
  });

  it('un almacenamiento dañado no truena: se lee como vacío', () => {
    localStorage.setItem('tlp_packaging_exceptions_v1', '{no es json');
    expect(loadPackagingExceptions('2026-12-09')).toEqual([]);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import {
  docProgress,
  getDocDownloads,
  markDocDownloaded,
} from '@infrastructure/storage/DocDownloadsRepository';

describe('DocDownloadsRepository (palomita de documentos descargados)', () => {
  beforeEach(() => window.localStorage.clear());

  it('marca por fecha, destino, tipo y envío, y persiste; bajar otra vez suma al contador', () => {
    markDocDownloaded('2026-12-08', 'GM SAN LUIS P', 'pl', 'GMP261140', new Date('2026-12-08T15:00:00Z'));
    markDocDownloaded('2026-12-08', 'GM SAN LUIS P', 'pl', 'GMP261140', new Date('2026-12-08T16:00:00Z'));
    const d = getDocDownloads('2026-12-08', 'GM SAN LUIS P');
    expect(d.pl?.GMP261140).toEqual({ at: '2026-12-08T16:00:00.000Z', count: 2 });
    // otro destino / otra fecha no se contaminan
    expect(getDocDownloads('2026-12-08', 'GM SILAO')).toEqual({});
    expect(getDocDownloads('2026-12-09', 'GM SAN LUIS P')).toEqual({});
  });

  it('docProgress cuenta documentos (tipo × envío) ya descargados', () => {
    markDocDownloaded('2026-12-08', 'GM SAN LUIS P', 'pl', 'A');
    markDocDownloaded('2026-12-08', 'GM SAN LUIS P', 'ci', 'A');
    markDocDownloaded('2026-12-08', 'GM SAN LUIS P', 'pl', 'B');
    const d = getDocDownloads('2026-12-08', 'GM SAN LUIS P');
    expect(docProgress(d, ['pl', 'ci'], ['A', 'B'])).toEqual({ done: 3, total: 4 });
    expect(docProgress(d, ['pl'], ['A', 'B'])).toEqual({ done: 2, total: 2 });
    expect(docProgress(d, ['bol'], ['A'])).toEqual({ done: 0, total: 1 });
    expect(docProgress(d, [], ['A'])).toEqual({ done: 0, total: 0 });
  });

  it('un almacenamiento corrupto no rompe nada', () => {
    window.localStorage.setItem('tlp_doc_downloads_v1', '{no es json');
    expect(getDocDownloads('2026-12-08', 'X')).toEqual({});
    markDocDownloaded('2026-12-08', 'X', 'bol', 'Z');
    expect(getDocDownloads('2026-12-08', 'X').bol?.Z?.count).toBe(1);
  });
});

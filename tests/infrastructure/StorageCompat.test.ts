/**
 * Fase 1 — los módulos de edi/ y la hora de etiquetas ahora guardan por el núcleo único
 * (safeGetItem/safeSetItem). Mismas llaves, mismo formato: lo guardado antes se sigue leyendo,
 * y una cuota llena ya no truena (deja el aviso visible).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAsnDestinations, saveAsnDestinations } from '@infrastructure/edi/AsnDestinations';
import { loadDelfor830, saveDelfor830, type Delfor830Entry } from '@infrastructure/edi/Delfor830';
import { loadGmCodeList, saveGmCodeList } from '@infrastructure/edi/GmCodeListAdapter';
import { loadGmLabelSpecs, saveGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { loadAsnLog } from '@infrastructure/edi/AsnBuilder';
import {
  clearGmPlanTemplate,
  loadGmPlanTemplate,
  saveGmPlanTemplate,
} from '@infrastructure/edi/GmDailyPlanExporter';
import { saveDocTemplate } from '@infrastructure/storage/DocTemplateRepository';
import { loadLabelShipTime, saveLabelShipTime } from '@infrastructure/storage/LabelShipTimeRepository';
import { clearStorageErrors, getStorageErrors } from '@infrastructure/storage/WorkStatePersistence';

const entry: Delfor830Entry = {
  plant: 'RAMOS',
  partCode: '84512345',
  poNumber: 'PO1',
  typeOfPackage: 'BOX',
  receivingDock: 'D1',
  deliveryLocation: 'L1',
  modelYear: '2027',
  cumQty: 10,
  cumDate: '2026-12-01',
};

beforeEach(() => {
  window.localStorage.clear();
  clearStorageErrors();
});
afterEach(() => vi.restoreAllMocks());

describe('lectura de datos guardados con el formato de siempre', () => {
  it('830: llave tlp_delfor830_v1 con arreglo JSON', () => {
    window.localStorage.setItem('tlp_delfor830_v1', JSON.stringify([entry]));
    expect(loadDelfor830()).toEqual([entry]);
  });
  it('830: JSON roto o de otro tipo se lee como vacío', () => {
    window.localStorage.setItem('tlp_delfor830_v1', '{no es json');
    expect(loadDelfor830()).toEqual([]);
    window.localStorage.setItem('tlp_delfor830_v1', '{"a":1}');
    expect(loadDelfor830()).toEqual([]);
  });
  it('bitácora ASN: llave tlp_asn_log_v1', () => {
    const log = { GMX: { P1: [{ invoiceNo: 'A1' }] } };
    window.localStorage.setItem('tlp_asn_log_v1', JSON.stringify(log));
    expect(loadAsnLog()).toEqual(log);
    window.localStorage.setItem('tlp_asn_log_v1', '[]');
    expect(loadAsnLog()).toEqual({});
  });
  it('lista de códigos GM y especificaciones de etiqueta: ida y vuelta por su llave', () => {
    saveGmCodeList([]);
    expect(loadGmCodeList()).toEqual([]);
    saveGmLabelSpecs([]);
    expect(loadGmLabelSpecs()).toEqual([]);
    expect(window.localStorage.length).toBe(2);
  });
  it('destinos ASN: guardar y volver a leer conserva lo capturado', () => {
    const [first] = loadAsnDestinations();
    saveAsnDestinations([{ ...first!, gmCode: first!.gmCode }]);
    expect(loadAsnDestinations()[0]!.gmCode).toBe(first!.gmCode);
  });
  it('plantilla del plan GM: guarda, lee y borra', () => {
    const buf = new Uint8Array([1, 2, 3, 250]).buffer;
    saveGmPlanTemplate(buf);
    expect(Array.from(new Uint8Array(loadGmPlanTemplate()!))).toEqual([1, 2, 3, 250]);
    clearGmPlanTemplate();
    expect(loadGmPlanTemplate()).toBeNull();
  });
  it('hora de etiquetas: llave tlp_label_ship_time_v1 por destino', () => {
    window.localStorage.setItem('tlp_label_ship_time_v1', JSON.stringify({ 'GM RAMOS': '0930' }));
    expect(loadLabelShipTime('GM RAMOS')).toBe('0930');
    expect(loadLabelShipTime('GM SILAO')).toBeUndefined();
    saveLabelShipTime('GM SILAO', '1015');
    expect(JSON.parse(window.localStorage.getItem('tlp_label_ship_time_v1')!)).toEqual({
      'GM RAMOS': '0930',
      'GM SILAO': '1015',
    });
  });
});

describe('cuota llena: deja aviso visible y los guardados con aviso propio siguen lanzando', () => {
  const quota = () =>
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

  it('guardar 830 lanza (como antes, el llamador avisa) y queda el aviso de cuota', () => {
    quota();
    expect(() => saveDelfor830([entry])).toThrow();
    expect(getStorageErrors().some((e) => e.key === 'tlp_delfor830_v1' && e.kind === 'quota')).toBe(true);
  });
  it('guardar plantilla de documento lanza para que la pantalla avise', () => {
    quota();
    expect(() => saveDocTemplate('GM RAMOS', 'pl', new Uint8Array([1]).buffer, 'x.xlsx')).toThrow();
    expect(getStorageErrors().length).toBeGreaterThan(0);
  });
  it('la hora de etiquetas (guardado silencioso) no lanza y deja el aviso', () => {
    quota();
    expect(() => saveLabelShipTime('GM RAMOS', '1000')).not.toThrow();
    expect(getStorageErrors().some((e) => e.key === 'tlp_label_ship_time_v1')).toBe(true);
  });
});

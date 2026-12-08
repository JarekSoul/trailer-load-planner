import { describe, expect, it } from 'vitest';
import { buildAsn, teEquipment } from '@infrastructure/edi/AsnBuilder';
import { DEFAULT_ASN_DESTINATIONS, loadAsnDestinations } from '@infrastructure/edi/AsnDestinations';
import { parseDelfor830 } from '@infrastructure/edi/Delfor830';
import type { PackingListDoc } from '@infrastructure/docs/PackingListGenerator';
import type { GmLabelSpec } from '@infrastructure/edi/GmLabelSpecs';

const H = [
  'Ship-to_Location_Identification', 'Part_Number', 'Model_Year', 'Receiving_Dock_Code', 'Delivery_Location_Code',
  'PO_Number', 'Actual_CUM_QTY', 'Actual_CUM_DespatchDate', 'Type_of_Package', 'QTY_Per_Package',
].join(',');
const R = (plant: string, part: string, dock: string, po: string, cum: number, date: string, type: string, std: number) =>
  [plant, part, '6', dock, dock, po, cum, date, type, std].join(',');
const csv = ['C', H,
  R('17177', '84930061', '7', '43R2001X', 4152, '20261110', '0000CART', 24),
  R('23765', '85124940', 'CEVA', '3NZ20025', 14398, '20261201', 'MAC56926', 24),
  R('23005', '86798911', '0', '3NZ20028', 10176, '20261202', 'AHB57789', 32),
].join('\n');

const line = (dest: string, part: string, pallets: number, pieces: number, net: number, gross: number) => ({
  gmDestination: dest, partCode: part, easCode: '', lizhongCode: '', pieces, pallets, piecesPerPallet: 24,
  netKg: net, grossKg: gross, unitPrice: null, amount: null,
});
const mk = (dest: string, lines: ReturnType<typeof line>[]) =>
  ({ invoiceNo: 'GMX1', destinations: [dest], lines, missingData: [] }) as unknown as PackingListDoc;
const run = (d: PackingListDoc) =>
  buildAsn({
    doc: d, planDate: '2026-12-08', shipTime: '15:00', destinations: DEFAULT_ASN_DESTINATIONS,
    entries830: parseDelfor830(csv), labelSpecs: [] as GmLabelSpec[], trailerInfo: { trailerNo: '5394001', sealNo: 'S1' }, log: {},
  });

describe('ASN por destino', () => {
  it('el equipo siempre va como TE-<No. de caja>, sin duplicar el prefijo', () => {
    expect(teEquipment('487128')).toBe('TE-487128');
    expect(teEquipment('TE-487128')).toBe('TE-487128');
    expect(teEquipment('te 487128')).toBe('TE-487128');
    expect(teEquipment('')).toBe('');
    const r = run(mk('GM', [line('GM', '85124940', 3, 72, 100, 120)]));
    expect(r.csv.split('\r\n')[2]!.split(',')[19]).toBe('TE-5394001');
  });

  it('Burton sale en el formato viejo GMCSVFLAT de 28 columnas', () => {
    const r = run(mk('GM BURTON MI', [line('GM BURTON MI', '84930061', 8, 192, 3000, 3456)]));
    const lines = r.csv.split('\r\n');
    expect(r.format).toBe('burton');
    expect(lines[0]).toBe('DESADV,GMCSVFLAT,1,ZZ:PAF,ZZ:99W' + ','.repeat(23));
    expect(lines[1]!.split(',')).toHaveLength(28);
    expect(lines[2]).toBe('GMX1,20261208-1500,,3456,3000,KGM,8,P114268,17501,17177,951586153,,,7,ROCO,M,TE,5394001,0000CART,,,,8,84930061,43R2001X,4344,192,EA');
  });

  it('Silao usa método E, dock y tipo por defecto cuando el 830 trae dock 0', () => {
    const r = run(mk('GM SILAO', [line('GM SILAO', '86798911', 6, 48, 1000, 1100)]));
    const c = r.csv.split('\r\n')[2]!.split(',');
    expect(c[15]).toBe('ANDROID');
    expect(c[17]).toBe('E');
    expect(c[18]).toBe('TLXA');
    expect(c[8]).toBe('LARMEX');
  });

  it('una parte repetida en el mismo envío acumula renglón tras renglón', () => {
    const r = run(mk('GM', [line('GM', '85124940', 3, 72, 100, 120), line('GM', '85124940', 2, 24, 50, 60)]));
    const rows = r.csv.split('\r\n').slice(2, 4).map((x) => x.split(',')[27]);
    expect(rows).toEqual(['14470', '14494']);
  });

  it('Factory Zero lleva nivel de empaque 3 y Orion/Fort Wayne método E', () => {
    const by = (g: string) => DEFAULT_ASN_DESTINATIONS.find((d) => d.gmCode === g)!;
    expect(by('GM FACTORY ZERO').packagingLevel).toBe('3');
    expect(by('ORION')).toMatchObject({ scac: 'ATGW', carrierRef: 'FLENSA', method: 'E', dock: '3XXXX' });
    expect(by('GM FORT WAYNE')).toMatchObject({ scac: 'FEDX', method: 'E', dock: 'T2ANDRV' });
    expect(by('GM AUBURN HILLS').scac).toBe('');
  });

  it('un guardado viejo con campos vacíos no borra los valores por defecto', () => {
    window.localStorage.setItem('tlp_asn_destinations_v1', JSON.stringify([{ gmCode: 'GM SILAO', scac: '', carrierRef: '' }]));
    expect(loadAsnDestinations().find((d) => d.gmCode === 'GM SILAO')).toMatchObject({ scac: 'TLXA', carrierRef: 'LARMEX' });
    window.localStorage.clear();
  });
});

import { describe, expect, it } from 'vitest';
import { buildAsn, compareSpecsWith830, ASN_HEADERS } from '@infrastructure/edi/AsnBuilder';
import { DEFAULT_ASN_DESTINATIONS } from '@infrastructure/edi/AsnDestinations';
import { find830, mergeDelfor830, parseDelfor830 } from '@infrastructure/edi/Delfor830';
import type { PackingListDoc } from '@infrastructure/docs/PackingListGenerator';
import type { GmLabelSpec } from '@infrastructure/edi/GmLabelSpecs';

const H = [
  'Ship-to_Location_Identification', 'Part_Number', 'Model_Year', 'Receiving_Dock_Code', 'Delivery_Location_Code',
  'PO_Number', 'Actual_CUM_QTY', 'Actual_CUM_DespatchDate', 'Type_of_Package', 'QTY_Per_Package',
].join(',');
const R = (plant: string, part: string, dock: string, po: string, cum: number, date: string, type: string, std: number) =>
  [plant, part, '6', dock, dock, po, cum, date, type, std].join(',');
const csv830 = [
  'CONTROL,LINE',
  H,
  R('23765', '85124940', 'CEVA', '3NZ20025', 14398, '20261201', 'MAC56926', 24),
  R('23765', '85124940', 'CEVA', '3NZ20025', 14398, '20261201', 'MAC56926', 24),
  R('23765', '85124942', 'CEVA', '3NZ20026', 1536, '20261201', 'MAC56926', 24),
  R('23765', '86774812', 'CEVA', '3NZ20027', 7560, '20261201', 'MAC56926', 24),
  R('23773', '26456296', 'VAA', '3NZ2002P', 284829, '20261204', '0000PCTN', 25),
].join('\r\n');

const line = (partCode: string, pallets: number, pieces: number, netKg: number, grossKg: number) => ({
  gmDestination: 'GM', partCode, easCode: '', lizhongCode: '', pieces, pallets, piecesPerPallet: 24,
  netKg, grossKg, unitPrice: null, amount: null,
});
const doc = {
  invoiceNo: 'GMM261202',
  destinations: ['GM'],
  lines: [line('85124940', 5, 120, 2000, 2220), line('85124942', 3, 72, 1200, 1332), line('86774812', 5, 120, 2000, 2220)],
  missingData: [],
} as unknown as PackingListDoc;

const base = () => ({
  doc,
  planDate: '2026-12-08',
  shipTime: '10:30',
  destinations: DEFAULT_ASN_DESTINATIONS,
  entries830: parseDelfor830(csv830),
  labelSpecs: [] as GmLabelSpec[],
  trailerInfo: { trailerNo: 'TE-487128', sealNo: 'YT133299' },
  log: {},
});

describe('Delfor830', () => {
  it('lee un renglón por (planta, parte) con PO, tipo, dock, STD y acumulado', () => {
    const e = parseDelfor830(csv830);
    expect(e).toHaveLength(4);
    expect(find830(e, ['23765'], '85124940')).toMatchObject({
      poNumber: '3NZ20025', typeOfPackage: 'MAC56926', receivingDock: 'CEVA', packageStd: 24, cumQty: 14398, cumDate: '2026-12-01',
    });
    expect(find830(e, ['99999'], '85124940')).toBeUndefined();
  });

  it('al unir, gana la fecha de acumulado más reciente', () => {
    const old = parseDelfor830(csv830);
    const fresh = parseDelfor830([H, R('23765', '85124942', 'CEVA', '3NZ20026', 2000, '20261207', 'MAC56926', 24)].join('\n').replace(/^/, 'C\n'));
    const m = mergeDelfor830(old, fresh);
    expect(find830(m, ['23765'], '85124942')?.cumQty).toBe(2000);
  });
});

describe('buildAsn — Ramos GMM261202 (ASN real)', () => {
  it('reproduce renglón por renglón el ASN de GM', () => {
    const r = buildAsn(base());
    expect(r.missing).toEqual([]);
    const expected = [
      'GMM261202,9,20261208-1030,20261208-1030,,2220-KG,2000-KG,5,REGIO,GMM261202,88835,23765,951586153,,,CEVA,12,M,REGA,TE-487128,YT133299,4,MAC56926,5,85124940,6,3NZ20025,14518,120,EA,,,',
      'GMM261202,9,20261208-1030,20261208-1030,,1332-KG,1200-KG,3,REGIO,GMM261202,88835,23765,951586153,,,CEVA,12,M,REGA,TE-487128,YT133299,4,MAC56926,3,85124942,6,3NZ20026,1608,72,EA,,,',
      'GMM261202,9,20261208-1030,20261208-1030,,2220-KG,2000-KG,5,REGIO,GMM261202,88835,23765,951586153,,,CEVA,12,M,REGA,TE-487128,YT133299,4,MAC56926,5,86774812,6,3NZ20027,7680,120,EA,,,',
    ];
    const lines = r.csv.split('\r\n');
    expect(lines[0]).toBe('DESADV,MGOCSVFLAT,1,ZZ:BFT,ZZ:99W' + ','.repeat(28));
    expect(lines[1]).toBe(ASN_HEADERS.join(','));
    expect(lines.slice(2, 5)).toEqual(expected);
    expect(r.csv.endsWith('\r\n')).toBe(true);
  });

  it('suma al acumulado los ASN ya generados después de la fecha del 830', () => {
    const r = buildAsn({
      ...base(),
      log: {
        GM: {
          '85124940': [
            { invoiceNo: 'GMM261199', date: '2026-12-05', pieces: 240 }, // posterior al 830 → suma
            { invoiceNo: 'GMM261100', date: '2026-11-30', pieces: 999 }, // ya incluido en el 830
            { invoiceNo: 'GMM261202', date: '2026-12-08', pieces: 120 }, // el mismo envío no se duplica
          ],
        },
      },
    });
    expect(r.rows[0]![27]).toBe('14758'); // 14398 + 240 + 120
  });

  it('avisa lo que falta (caja, sello, hora, parte fuera del 830, configuración)', () => {
    const r = buildAsn({ ...base(), shipTime: undefined, trailerInfo: {}, entries830: [], destinations: DEFAULT_ASN_DESTINATIONS.map((d) => ({ ...d, scac: '' })) });
    expect(r.missing.join('|')).toMatch(/No\. de caja/);
    expect(r.missing.join('|')).toMatch(/No\. de sello/);
    expect(r.missing.join('|')).toMatch(/hora del embarque/);
    expect(r.missing.join('|')).toMatch(/no está en el 830/);
    expect(r.missing.join('|')).toMatch(/SCAC/);
    expect(r.rows[0]![2]).toBe('20261208-0000');
  });

  it('el PO sale de Etiquetas solo si el 830 no lo trae', () => {
    const spec = { destination: 'RAMOS (GM)', gmCode: 'GM', truckGroupKey: 'RAMOS', partCode: '85124940', values: {}, poNumber: 'ETQ1' } as GmLabelSpec;
    const r = buildAsn({ ...base(), entries830: [], labelSpecs: [spec] });
    expect(r.rows[0]![26]).toBe('ETQ1');
  });
});

describe('compareSpecsWith830', () => {
  it('detecta PO y STD distintos entre Etiquetas y 830', () => {
    const specs = [
      { destination: 'SAN LUIS POTOSI', gmCode: 'GM SAN LUIS P', truckGroupKey: 'SAN_LUIS_POTOSI', partCode: '26456296', values: {}, poNumber: '3NZ2002M', packageStd: 25 },
      { destination: 'RAMOS (GM)', gmCode: 'GM', truckGroupKey: 'RAMOS', partCode: '85124940', values: {}, poNumber: '3NZ20025', packageStd: 12 },
    ] as GmLabelSpec[];
    const d = compareSpecsWith830(specs, parseDelfor830(csv830), DEFAULT_ASN_DESTINATIONS);
    expect(d).toEqual([
      { destination: 'San Luis Potosí', partCode: '26456296', field: 'PO', etiquetas: '3NZ2002M', edi830: '3NZ2002P' },
      { destination: 'Ramos', partCode: '85124940', field: 'STD', etiquetas: '12', edi830: '24' },
    ]);
  });
});

describe('EDI diario (DELJIT) — acumulado', () => {
  const deljit = (cum: number, end: string) =>
    [
      'DELJIT,DELIVERY JUST IN TIME,SenderID:,ZZ:BFT,RecipientID:,ZZ:99W',
      'Message_Number,Ship_To_Identification,Part_Number,CUM_Shipped_QTY,CUM_End_Date,Forecast_Qty',
      `26341,23773,26456296,${cum},${end},9450`,
      `26341,23773,26456296,${cum},${end},1275`,
    ].join('\r\n');

  it('lee CUM_Shipped_QTY y CUM_End_Date por planta y parte', async () => {
    const { parseDeljitCum, isDeljit } = await import('@infrastructure/edi/Delfor830');
    expect(isDeljit(deljit(1, '20261206'))).toBe(true);
    expect(parseDeljitCum(deljit(284829, '20261206'))).toEqual([
      { plant: '23773', partCode: '26456296', cumQty: 284829, cumDate: '2026-12-06' },
    ]);
  });

  it('el acumulado nuevo reemplaza al viejo, conserva el PO del 830 y el viejo no pisa al nuevo', async () => {
    const { parseDeljitCum, applyCumUpdates } = await import('@infrastructure/edi/Delfor830');
    const e830 = parseDelfor830(csv830); // SLP cum 284829 al 2026-12-04
    const up = applyCumUpdates(e830, parseDeljitCum(deljit(286229, '20261207')));
    expect(find830(up, ['23773'], '26456296')).toMatchObject({ cumQty: 286229, cumDate: '2026-12-07', poNumber: '3NZ2002P' });
    const old = applyCumUpdates(up, parseDeljitCum(deljit(283429, '20261203')));
    expect(find830(old, ['23773'], '26456296')?.cumQty).toBe(286229);
  });
});

describe('buildAsn — pesos y tarimas como el CI', () => {
  it('conserva los decimales del peso del CI y no redondea a entero', () => {
    const d = { ...doc, lines: [line('85124940', 1, 24, 400.4, 444.28)] } as unknown as PackingListDoc;
    const r = buildAsn({ ...base(), doc: d });
    expect(r.rows[0]![5]).toBe('444.28-KG');
    expect(r.rows[0]![6]).toBe('400.4-KG');
  });
});

describe('Excepción de empaque en el ASN', () => {
  const slpSpec = {
    destination: 'SAN LUIS POTOSI', gmCode: 'GM SAN LUIS P', truckGroupKey: 'SAN_LUIS_POTOSI',
    partCode: '26456296', values: {}, poNumber: '3NZ2002P', packageStd: 25,
  } as GmLabelSpec;
  const slpLine = (extra: Record<string, unknown>) => ({
    gmDestination: 'GM SAN LUIS P', partCode: '26456296', easCode: '', lizhongCode: '', pieces: 1400, pallets: 56,
    piecesPerPallet: 25, netKg: 2000, grossKg: 2300, unitPrice: null, amount: null, ...extra,
  });
  const slpDoc = (l: unknown) =>
    ({ invoiceNo: 'GMS261209', destinations: ['GM SAN LUIS P'], lines: [l], missingData: [] }) as unknown as PackingListDoc;
  const iPallets = ASN_HEADERS.indexOf('Number of Package');
  const iCum = ASN_HEADERS.indexOf('Cumulative Quantity Shipped');
  const iQty = ASN_HEADERS.indexOf('Despatch Quanity');

  it('sin excepción sigue igual: tarimas por el estándar (56) y acumulado con las piezas planeadas', () => {
    const r = buildAsn({ ...base(), doc: slpDoc(slpLine({})), labelSpecs: [slpSpec] });
    expect(r.rows[0]![iPallets]).toBe('56');
    expect(r.rows[0]![iCum]).toBe(String(284829 + 1400));
  });

  it('con excepción 42×30: 42 tarimas, 1,260 piezas y el acumulado suma lo realmente enviado', () => {
    const r = buildAsn({
      ...base(),
      doc: slpDoc(slpLine({ pieces: 1260, pallets: 42, piecesPerPallet: 30, packaging: [{ pallets: 42, piecesPerPallet: 30 }] })),
      labelSpecs: [slpSpec],
    });
    expect(r.rows[0]![iPallets]).toBe('42'); // ceil(1260/25) = 51 si ignorara la excepción
    expect(r.rows[0]![iQty]).toBe('1260');
    expect(r.rows[0]![iCum]).toBe(String(284829 + 1260));
  });

  it('envío exacto: una línea por tipo de tarima (7×20 y 1×3) con su peso y el acumulado corrido', () => {
    const r = buildAsn({
      ...base(),
      doc: slpDoc(slpLine({
        pieces: 143, pallets: 8, piecesPerPallet: 20, netKg: 2574, grossKg: 2609.75,
        packaging: [{ pallets: 7, piecesPerPallet: 20 }, { pallets: 1, piecesPerPallet: 3 }],
        stdPiecesPerPallet: 20, netKgPerPallet: 360, grossKgPerPallet: 365,
      })),
      labelSpecs: [slpSpec],
    });
    expect(r.rows).toHaveLength(2);
    expect(r.rows.map((x) => [x[iPallets], x[iQty], x[iCum]])).toEqual([
      ['7', '140', String(284829 + 140)],
      ['1', '3', String(284829 + 143)],
    ]);
    expect(r.rows.map((x) => x[5])).toEqual(['2555-KG', '54.75-KG']);
  });
});

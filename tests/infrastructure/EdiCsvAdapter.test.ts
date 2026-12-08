import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  getWeekEndYYYYMMDD,
  computeUpcomingDayOrders,
  nextPlanningDayYYYYMMDD,
  parseEdiFiles,
  upcomingPlanningDays,
  slugify,
} from '@infrastructure/edi/EdiCsvAdapter';

function toArrayBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

describe('EdiCsvAdapter', () => {
  it('filters DELJIT CSV rows by today date and sums matching part + destination', () => {
    const csv1 = [
      'DELJIT,DELIVERY JUST IN TIME,99W',
      'ColA,ColB,Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261125-1300,500',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261125-1800,300',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261126-0900,999',
      'x,y,SALTILLO PLANT,NP-8820,20261125-0800,0',
    ].join('\n');

    const csv2 = [
      'DELJIT,DELIVERY JUST IN TIME,99W',
      'ColA,ColB,Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261125-2000,200',
      'x,y,LAREDO DC,NP-9999,20261125-1100,150',
    ].join('\n');

    const result = parseEdiFiles(
      [
        { fileName: 'file1.csv', buffer: toArrayBuffer(csv1) },
        { fileName: 'file2.csv', buffer: toArrayBuffer(csv2) },
      ],
      '20261125',
      new Set(['NP-4471']),
    );

    expect(result.errors).toEqual([]);
    expect(result.filesProcessed).toBe(2);
    expect(result.rowsFound).toBe(4);
    expect(result.rowsSkipped).toBe(1);
    expect(result.unknownParts).toEqual(['NP-9999']);
    expect(result.orders).toEqual([
      {
        partCode: 'NP-4471',
        destinationName: 'SAN LUIS POTOSI ASSEMBLY',
        destinationId: slugify('SAN LUIS POTOSI ASSEMBLY'),
        pieces: 1000,
      },
      {
        partCode: 'NP-9999',
        destinationName: 'LAREDO DC',
        destinationId: slugify('LAREDO DC'),
        pieces: 150,
      },
    ]);
  });

  it('demandByDate trae todas las fechas crudas; para hoy suma lo mismo que orders', () => {
    const csv = [
      'DELJIT,DELIVERY JUST IN TIME,99W',
      'ColA,ColB,Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261125-1300,500',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261125-1800,300',
      'x,y,SAN LUIS POTOSI ASSEMBLY,NP-4471,20261126-0900,999',
      'x,y,SALTILLO PLANT,NP-8820,20261125-0800,0',
      'x,y,LAREDO DC,NP-9999,20261125-1100,150',
      'x,y,LAREDO DC,NP-9999,20261215-1100,70',
    ].join('\n');
    const result = parseEdiFiles([{ fileName: 'f.csv', buffer: toArrayBuffer(csv) }], '20261125');
    const sum = (list: { pieces: number }[] = []) => list.reduce((s, x) => s + x.pieces, 0);
    expect(sum(result.demandByDate['20261125'])).toBe(sum(result.orders));
    expect(sum(result.demandByDate['20261125'])).toBe(950);
    expect(result.demandByDate['20261125']).toHaveLength(3);
    expect(Object.keys(result.demandByDate).sort()).toEqual(['20261125', '20261126', '20261215']);
    expect(sum(result.demandByDate['20261126'])).toBe(999);
    expect(sum(result.demandByDate['20261215'])).toBe(70);
  });

  it('parses Excel workbook buffers (.xlsm/.xlsx) with DELJIT layout', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['DELJIT', 'DELIVERY JUST IN TIME'],
      ['Ship_To_Plant_Name', 'Part_Number', 'Forecast_Date', 'Forecast_Qty'],
      ['MONTERREY PLANT', 'NP-3105', '20261125-1300', 1200],
      ['MONTERREY PLANT', 'NP-3105', '20261127-1300', 5000],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'EDI');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const result = parseEdiFiles(
      [{ fileName: 'pedidos.xlsm', buffer: out }],
      '20261125',
      new Set(['NP-3105']),
    );

    expect(result.errors).toEqual([]);
    expect(result.filesProcessed).toBe(1);
    expect(result.rowsFound).toBe(1);
    expect(result.orders).toEqual([
      {
        partCode: 'NP-3105',
        destinationName: 'MONTERREY PLANT',
        destinationId: 'monterrey-plant',
        pieces: 1200,
      },
    ]);
  });

  it('reports per-file error when required columns are missing', () => {
    const badCsv = ['DELJIT', 'Col1,Col2', 'a,b'].join('\n');
    const result = parseEdiFiles([{ fileName: 'bad.csv', buffer: toArrayBuffer(badCsv) }], '20261125');

    expect(result.filesProcessed).toBe(0);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain('bad.csv');
  });

  it('extracts remaining orders of the current week for advance selection and excludes next week', () => {
    // 20261125 is Wednesday -> Sunday of that week is 20261129
    expect(getWeekEndYYYYMMDD('20261125')).toBe('20261129');

    const csv = [
      'DELJIT,DELIVERY JUST IN TIME,99W',
      'Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
      'SALTILLO PLANT,NP-4471,20261125-0800,100', // today
      'SALTILLO PLANT,NP-4471,20261126-0800,250', // Thursday (this week)
      'SALTILLO PLANT,NP-4471,20261129-1200,350', // Sunday (this week)
      'SALTILLO PLANT,NP-4471,20261130-0800,900', // Monday next week -> excluded
    ].join('\n');

    const result = parseEdiFiles(
      [{ fileName: 'week.csv', buffer: toArrayBuffer(csv) }],
      '20261125',
      new Set(['NP-4471']),
    );

    expect(result.weekEnd).toBe('20261129');
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]?.pieces).toBe(100);
    expect(result.weeklyOrders).toEqual([
      {
        partCode: 'NP-4471',
        destinationName: 'SALTILLO PLANT',
        destinationId: 'saltillo-plant',
        pieces: 600,
        dates: ['20261126', '20261129'],
      },
    ]);
  });

  it('próximos días a planear: viernes → sábado y lunes', () => {
    expect(upcomingPlanningDays('20261126')).toEqual([{ date: '20261127', includes: ['20261127'] }]);
    expect(upcomingPlanningDays('20261127')).toEqual([
      { date: '20261128', includes: ['20261128'] },
      { date: '20261130', includes: ['20261129', '20261130'] },
    ]);
    expect(upcomingPlanningDays('20261128')).toEqual([
      { date: '20261130', includes: ['20261129', '20261130'] },
    ]);
    expect(nextPlanningDayYYYYMMDD('20261127')).toBe('20261128');
    expect(nextPlanningDayYYYYMMDD('20261231')).toBe('20270101');
  });

  it('en viernes separa la demanda del sábado y la del lunes (domingo se suma al lunes)', () => {
    const csv = [
      'DELJIT,DELIVERY JUST IN TIME,99W',
      'Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
      'GM SILAO,NP-1,20261127-0800,100',
      'GM SILAO,NP-1,20261128-0800,10',
      'GM SILAO,NP-1,20261129-0800,20',
      'GM SILAO,NP-1,20261130-0800,300',
      'GM SILAO,NP-1,20261201-0800,999',
    ].join('\n');
    const r = parseEdiFiles([{ fileName: 'a.csv', buffer: toArrayBuffer(csv) }], '20261127');
    expect(r.orders[0]?.pieces).toBe(100);
    expect(r.upcomingDays.map((d) => [d.date, d.orders[0]?.pieces])).toEqual([
      ['20261128', 10],
      ['20261130', 320],
    ]);
    expect(r.tomorrowOrders[0]?.pieces).toBe(10);
    expect(r.weekEnd).toBe('20261130');
  });

  it('encadena sobrantes: hoy → sábado → lunes', () => {
    const o = (pieces: number, dest = 'GM SILAO') => ({
      partCode: 'NP-1',
      destinationId: slugify(dest),
      destinationName: dest,
      pieces,
    });
    const upcomingDays = [
      { date: '20261128', orders: [o(10)] },
      { date: '20261130', orders: [o(320)] },
    ];
    const base = {
      originalToday: [o(100)],
      sentToday: [o(80)], // faltaron 20 hoy
      upcomingDays,
    };
    // sábado = 20 de sobrante + 10
    expect(computeUpcomingDayOrders({ ...base, sentByDate: {}, targetDate: '20261128' })[0]?.pieces).toBe(30);
    // sábado enviado completo → lunes = 320
    expect(
      computeUpcomingDayOrders({ ...base, sentByDate: { '20261128': [o(30)] }, targetDate: '20261130' })[0]
        ?.pieces,
    ).toBe(320);
    // sábado no se embarca → todo pasa al lunes
    expect(
      computeUpcomingDayOrders({ ...base, sentByDate: { '20261128': [] }, targetDate: '20261130' })[0]
        ?.pieces,
    ).toBe(350);
    // empareja plan guardado (código GM) con EDI (nombre de planta)
    expect(
      computeUpcomingDayOrders({
        ...base,
        sentByDate: { '20261128': [{ partCode: 'NP-1', destinationId: 'GM SILAO', destinationName: 'GM SILAO', pieces: 30 }] },
        targetDate: '20261130',
        destinationKey: (n) => n.toUpperCase().replace('SILAO ASSEMBLY', 'GM SILAO'),
      })[0]?.pieces,
    ).toBe(320);
  });

  it('entre semana el siguiente día sigue siendo mañana', () => {
    const csv = [
      'DELJIT',
      'Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
      'GM SILAO,NP-1,20261126-0800,50',
      'GM SILAO,NP-1,20261127-0800,70',
    ].join('\n');
    const r = parseEdiFiles([{ fileName: 'a.csv', buffer: toArrayBuffer(csv) }], '20261125');
    expect(r.nextDay).toBe('20261126');
    expect(r.upcomingDays).toHaveLength(1);
    expect(r.tomorrowOrders[0]?.pieces).toBe(50);
  });
});

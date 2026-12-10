import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  buildGmDailyPlanRows,
  computeTomorrowOrdersWithCarryover,
  exportGmDailyPlanWorkbookBlob,
  formatInvoiceNumber,
  detectGmCodeListColumns,
  parseGmCodeListFile,
  resolveGmDestination,
} from '@infrastructure/index';

function toArrayBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

describe('GM Code List & Daily Plan Exporter', () => {
  it('parses CS PZ LZMX CSV carrying forward destination blocks', () => {
    const csv = [
      '"EAS Material Code","Customer P/Ns","Lizhong P/Ns","Destination KEY",,,,DESTINO',
      '1001182329,86798911,10096-1885,GM SILAO,32,1024,,SILAO',
      '1001220490,85703656,10098-2290,,22,528,,',
      '1001171950,26456296,10071-1775,GM SAN LUIS P,56,1400,,SAN LUIS POTOSI',
      '1001220427,42912322,10094-22100,GM SPRINGHILL,,,,SPRINGHILL',
      '1001220403,86819032,10101-2290,GM FACTORY ZERO,32,768,,FACTORY ZERO',
    ].join('\n');

    const entries = parseGmCodeListFile('CS_PZ_LZMX.csv', toArrayBuffer(csv));
    expect(entries).toHaveLength(5);
    expect(entries[1]).toMatchObject({
      easCode: '1001220490',
      partCode: '85703656',
      lizhongCode: '10098-2290',
      destinationKey: 'GM SILAO',
      realDestination: 'SILAO',
    });
  });

  it('lee el layout nuevo (precio y pesos en D/E/F) detectando columnas por encabezado', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      [
        'EAS物料编码\nEAS Material Code',
        'PN客户部件号\nCustomer P/Ns',
        '产品\nLizhong P/Ns',
        'Precio Unitario (Cambia cada mes)',
        'Peso neto por pallet',
        'peso bruto por pallet',
        '目的地\nDestination KEY',
        null,
        null,
        'DESTINO',
        null,
        'PN客户部件号\nCustomer P/Ns',
        'EAS物料编码\nEAS Material Code',
        'SE LLENA CON X NO. PALLETS',
        'SE LLENA CON X NO. DE PIEZAS',
      ],
      [1001182329, 86798911, '10096-1885', 119.8997401, 500, 540, 'GM SILAO', null, null, 'SILAO', null, 86798911, 1001182329, 32, 1024],
      [1001220490, 85703656, '10098-2290', '179.52107404', 500, 540, null, null, null, null, null, 85703656, 1001220490, 22, null],
      [1001201185, 84930061, '10141-2090', '??', null, null, 'GM BURTON MI', null, null, 'BURTON', null, 84930061, 1001201288, null, null],
    ]);
    // Formato de 2 decimales: el lector debe tomar el valor real, no el texto mostrado
    ws['D2']!.z = '0.00';
    XLSX.utils.book_append_sheet(wb, ws, 'Hoja1');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const header = XLSX.utils.sheet_to_json(ws, { header: 1 })[0] as unknown[];
    expect(detectGmCodeListColumns(header)).toEqual({
      easCode: 0,
      partCode: 1,
      lizhongCode: 2,
      unitPrice: 3,
      netKgPerPallet: 4,
      grossKgPerPallet: 5,
      destinationKey: 6,
      realDestination: 9,
      palletsPerTrailer: 13,
      piecesPerTrailer: 14,
    });

    const entries = parseGmCodeListFile('Lista_de_codigos_CS_PZ_LZMX.xlsx', buf);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      easCode: '1001182329',
      partCode: '86798911',
      destinationKey: 'GM SILAO',
      realDestination: 'SILAO',
      unitPrice: 119.8997401,
      netKgPerPallet: 500,
      grossKgPerPallet: 540,
      palletsPerTrailer: 32,
      piecesPerTrailer: 1024,
      piecesPerPallet: 32,
    });
    expect(entries[1]).toMatchObject({ unitPrice: 179.52107404, destinationKey: 'GM SILAO' });
    expect(entries[2]?.unitPrice).toBeUndefined(); // "??"
    expect(entries[2]?.easCode).toBe('1001201185'); // se usa la columna A
  });

  it('resolves Mexico and US destinations and groups Springhill + Factory Zero on the same truck', () => {
    expect(resolveGmDestination('SILAO')).toMatchObject({
      customerCode: 'PT000118',
      gmCode: 'GM SILAO',
      invoicePrefix: 'GMS',
    });
    expect(resolveGmDestination('SAN LUIS POTOSI')).toMatchObject({
      customerCode: 'PT000118',
      gmCode: 'GM SAN LUIS P',
      invoicePrefix: 'GMP',
    });
    expect(resolveGmDestination('RAMOS')).toMatchObject({
      customerCode: 'PT000118',
      gmCode: 'GM',
      invoicePrefix: 'GMM',
    });

    const sh = resolveGmDestination('SPRINGHILL');
    const fz = resolveGmDestination('FACTORY ZERO');
    expect(sh.customerCode).toBe('PT000117');
    expect(fz.customerCode).toBe('PT000117');
    expect(sh.invoicePrefix).toBe('GMU');
    expect(fz.invoicePrefix).toBe('GMU');
    expect(sh.truckGroupKey).toBe(fz.truckGroupKey);
  });

  it('formats consecutive invoice numbers and builds workbook rows starting at row 3', async () => {
    expect(formatInvoiceNumber('GMS', '2026-11-26', 12)).toBe('GMS261112');
    expect(formatInvoiceNumber('GMP', '2026-11-26', 34)).toBe('GMP261134');
    expect(formatInvoiceNumber('GMU', '2026-11-26', 35)).toBe('GMU261135');

    const gmCodes = [
      {
        easCode: '1001182329',
        partCode: '86798911',
        lizhongCode: '10096-1885',
        destinationKey: 'GM SILAO',
        realDestination: 'SILAO',
      },
      {
        easCode: '1001220427',
        partCode: '42912322',
        lizhongCode: '10094-22100',
        destinationKey: 'GM SPRINGHILL',
        realDestination: 'SPRINGHILL',
      },
      {
        easCode: '1001220403',
        partCode: '86819032',
        lizhongCode: '10101-2290',
        destinationKey: 'GM FACTORY ZERO',
        realDestination: 'FACTORY ZERO',
      },
    ];

    const orders = [
      { partCode: '86798911', destinationName: 'SILAO', destinationId: 'silao', pieces: 500 },
      {
        partCode: '42912322',
        destinationName: 'SPRINGHILL',
        destinationId: 'springhill',
        pieces: 300,
      },
      {
        partCode: '86819032',
        destinationName: 'FACTORY ZERO',
        destinationId: 'factory-zero',
        pieces: 200,
      },
    ];

    const { rows, missingCodes } = buildGmDailyPlanRows({
      orders,
      gmCodes,
      deliveryDate: '2026-11-26',
      counters: { GMS: 12, GMP: 34, GMM: 1, GMU: 35 },
    });

    expect(missingCodes).toEqual([]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      sn: 1,
      customer: 'GMM',
      easCustomerCode: 'PT000118',
      easCode: '1001182329',
      partCode: '86798911',
      lizhongCode: '10096-1885',
      pieces: 500,
      deliveryDate: '26/11/2026',
      trailerQty: 1,
      gmDestination: 'GM SILAO',
      invoiceNo: 'GMS261112',
    });
    // Springhill + Factory Zero comparten camión (un solo trailer) pero cada uno es un envío con su consecutivo
    expect(rows[1]?.customer).toBe('GM LLC');
    expect(rows[1]?.easCustomerCode).toBe('PT000117');
    expect(rows[1]?.trailerQty).toBe(1);
    expect(rows[1]).toMatchObject({ gmDestination: 'GM SPRINGHILL', invoiceNo: 'GMU261135' });
    expect(rows[2]?.trailerQty).toBe('');
    expect(rows[2]).toMatchObject({ gmDestination: 'GM FACTORY ZERO', invoiceNo: 'GMU261136' });

    const { blob } = await exportGmDailyPlanWorkbookBlob({
      orders,
      gmCodes,
      deliveryDate: '2026-11-26',
      counters: { GMS: 12, GMP: 34, GMM: 1, GMU: 35 },
    });
    const buf = await blob.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets['Hoja1']!;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1 });
    // Row index 1 (Excel row 2): C2 = EAS Customer Code, D2 = EAS Material Code
    expect(String(aoa[1]?.[2])).toContain('EAS Customer Code');
    expect(String(aoa[1]?.[3])).toContain('EAS Material Code');
    // Row index 2 (Excel row 3): A=1, B=GMM, C=PT000118, D=1001182329, E=86798911, H=26/11/2026, K=GMS261112
    expect(aoa[2]?.[0]).toBe(1);
    expect(aoa[2]?.[1]).toBe('GMM');
    expect(aoa[2]?.[2]).toBe('PT000118');
    expect(aoa[2]?.[3]).toBe('1001182329');
    expect(aoa[2]?.[4]).toBe('86798911');
    expect(aoa[2]?.[7]).toBe('26/11/2026');
    expect(aoa[2]?.[10]).toBe('GMS261112');
  });

  it('splits orders exceeding full-truck capacity into consecutive trucks and computes carryover', () => {
    const gmCodes = [
      {
        easCode: '1001171950',
        partCode: '26456296',
        lizhongCode: '10071-1775',
        destinationKey: 'GM SAN LUIS P',
        realDestination: 'SAN LUIS POTOSI',
        piecesPerTrailer: 1400,
      },
    ];

    const { rows, nextCounters } = buildGmDailyPlanRows({
      orders: [
        {
          partCode: '26456296',
          destinationName: 'SAN LUIS POTOSI',
          destinationId: 'san-luis-potosi',
          pieces: 2800,
        },
      ],
      gmCodes,
      deliveryDate: '2026-11-26',
      counters: { GMS: 1, GMP: 1, GMM: 1, GMU: 1 },
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ pieces: 1400, trailerQty: 1, invoiceNo: 'GMP261101' });
    expect(rows[1]).toMatchObject({ pieces: 1400, trailerQty: 1, invoiceNo: 'GMP261102' });
    expect(nextCounters.GMP).toBe(3);

    // Carryover: between today (200) and tomorrow (300) = 500; sent today = 300 -> tomorrow = 200
    const tomorrowNet = computeTomorrowOrdersWithCarryover(
      [{ partCode: '26456296', destinationId: 'slp', destinationName: 'SAN LUIS POTOSI', pieces: 200 }],
      [{ partCode: '26456296', destinationId: 'slp', destinationName: 'SAN LUIS POTOSI', pieces: 300 }],
      [{ partCode: '26456296', destinationId: 'slp', destinationName: 'SAN LUIS POTOSI', pieces: 300 }],
    );
    expect(tomorrowNet).toEqual([
      { partCode: '26456296', destinationId: 'slp', destinationName: 'SAN LUIS POTOSI', pieces: 200 },
    ]);
  });
});

describe('Excepción de empaque en el Plan del Día', () => {
  const gmCodes = [
    {
      easCode: '1001171950',
      partCode: '26456296',
      lizhongCode: '10071-1775',
      destinationKey: 'GM SAN LUIS P',
      realDestination: 'SAN LUIS POTOSI',
      piecesPerTrailer: 1400,
    },
  ];
  const orders = [
    { partCode: '26456296', destinationName: 'SAN LUIS POTOSI', destinationId: 'slp', pieces: 2800 },
  ];
  const counters = { GMS: 12, GMP: 34, GMM: 1, GMU: 35 };

  it('el camión con excepción manda 1,260 piezas y sigue siendo camión dedicado con su consecutivo', () => {
    const base = buildGmDailyPlanRows({ orders, gmCodes, deliveryDate: '2026-12-09', counters });
    const withEx = buildGmDailyPlanRows({
      orders,
      gmCodes,
      deliveryDate: '2026-12-09',
      counters,
      exceptions: [
        {
          date: '2026-12-09',
          partCode: '26456296',
          gmDestination: 'GM SAN LUIS P',
          truckIndex: 1,
          splits: [{ pallets: 42, piecesPerPallet: 30 }],
        },
      ],
    });
    expect(withEx.rows).toHaveLength(2);
    expect(withEx.rows[0]).toEqual(base.rows[0]);
    expect(withEx.rows[1]).toMatchObject({
      pieces: 1260,
      plannedPieces: 1400,
      packaging: [{ pallets: 42, piecesPerPallet: 30 }],
      trailerQty: 1,
      invoiceNo: base.rows[1]!.invoiceNo,
    });
    expect(withEx.nextCounters).toEqual(base.nextCounters);
  });

  it('sin excepciones el resultado es idéntico al de antes', () => {
    const a = buildGmDailyPlanRows({ orders, gmCodes, deliveryDate: '2026-12-09', counters });
    const b = buildGmDailyPlanRows({ orders, gmCodes, deliveryDate: '2026-12-09', counters, exceptions: [] });
    expect(b.rows).toEqual(a.rows);
  });

  it('una excepción de otra fecha no se aplica', () => {
    const { rows } = buildGmDailyPlanRows({
      orders,
      gmCodes,
      deliveryDate: '2026-12-09',
      counters,
      exceptions: [
        {
          date: '2026-12-10',
          partCode: '26456296',
          gmDestination: 'GM SAN LUIS P',
          truckIndex: 1,
          splits: [{ pallets: 42, piecesPerPallet: 30 }],
        },
      ],
    });
    expect(rows.map((r) => r.pieces)).toEqual([1400, 1400]);
  });
});

describe('Excepción de empaque en el Excel del Plan del Día', () => {
  it('la nota queda en Remark y los renglones normales no llevan nota', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const mkRow = (sn: number, extra: object) => ({
      sn, customer: 'GMM' as const, easCustomerCode: 'PT000118' as const, easCode: '1001171950', partCode: '26456296',
      lizhongCode: '10071-1775', pieces: 1400, deliveryDate: '09/12/2026', trailerQty: 1 as const,
      gmDestination: 'GM SAN LUIS P', invoiceNo: `GMS26120${sn}`, truckGroupKey: `SAN_LUIS_POTOSI#${sn - 1}`, ...extra,
    });
    const { writeGmDailyPlanRowsToBlob } = await import('@infrastructure/index');
    const blob = await writeGmDailyPlanRowsToBlob([
      mkRow(1, {}),
      mkRow(2, { pieces: 1260, plannedPieces: 1400, packaging: [{ pallets: 42, piecesPerPallet: 30 }] }),
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const remarks: string[] = [];
    ws.eachRow((r) => remarks.push(String(r.getCell(25).value ?? '')));
    expect(remarks.some((t) => t.includes('Excepción de empaque: 42×30 (plan 1400, faltan 140)'))).toBe(true);
    expect(remarks.filter((t) => t.includes('Excepción')).length).toBe(1);
  });
});

describe('Excepción de empaque: lo no enviado pasa a pendiente', () => {
  it('si salieron 1,260 de 1,400, mañana quedan 140 por enviar', async () => {
    const { computeUpcomingDayOrders, rowsToOrders } = await import('@infrastructure/index');
    const { rows } = buildGmDailyPlanRows({
      orders: [{ partCode: '26456296', destinationName: 'SAN LUIS POTOSI', destinationId: 'slp', pieces: 1400 }],
      gmCodes: [
        { easCode: '1', partCode: '26456296', lizhongCode: 'L', destinationKey: 'GM SAN LUIS P', realDestination: 'SAN LUIS POTOSI', piecesPerTrailer: 1400 },
      ],
      deliveryDate: '2026-12-09',
      counters: { GMS: 1, GMP: 1, GMM: 1, GMU: 1 },
      exceptions: [
        { date: '2026-12-09', partCode: '26456296', gmDestination: 'GM SAN LUIS P', truckIndex: 0, splits: [{ pallets: 42, piecesPerPallet: 30 }] },
      ],
    });
    const sent = rowsToOrders(rows);
    expect(sent[0]!.pieces).toBe(1260);
    const next = computeUpcomingDayOrders({
      originalToday: [{ partCode: '26456296', destinationName: 'GM SAN LUIS P', destinationId: 'slp', pieces: 1400 }],
      sentToday: sent,
      upcomingDays: [{ date: '20261210', orders: [] }],
      sentByDate: {},
      targetDate: '20261210',
    });
    expect(next.map((o) => o.pieces)).toEqual([140]);
  });
});

describe('Excepción de empaque: índice de camión con varias órdenes de la misma parte', () => {
  const gmCodes = [
    { easCode: '1', partCode: '26456296', lizhongCode: 'L', destinationKey: 'GM SAN LUIS P', realDestination: 'SAN LUIS POTOSI', piecesPerTrailer: 1400 },
  ];
  const order = { partCode: '26456296', destinationName: 'SAN LUIS POTOSI', destinationId: 'slp', pieces: 1400 };

  it('dos órdenes de 1,400: la excepción del camión 2 solo toca el segundo camión', () => {
    const { rows } = buildGmDailyPlanRows({
      orders: [order, order],
      gmCodes,
      deliveryDate: '2026-12-09',
      counters: { GMS: 1, GMP: 1, GMM: 1, GMU: 1 },
      exceptions: [
        { date: '2026-12-09', partCode: '26456296', gmDestination: 'GM SAN LUIS P', truckIndex: 1, splits: [{ pallets: 42, piecesPerPallet: 30 }] },
      ],
    });
    expect(rows.map((r) => r.pieces)).toEqual([1400, 1260]);
  });

  it('una orden de 2,800 y otra de 1,400: el camión 3 es el de la segunda orden', () => {
    const { rows } = buildGmDailyPlanRows({
      orders: [{ ...order, pieces: 2800 }, order],
      gmCodes,
      deliveryDate: '2026-12-09',
      counters: { GMS: 1, GMP: 1, GMM: 1, GMU: 1 },
      exceptions: [
        { date: '2026-12-09', partCode: '26456296', gmDestination: 'GM SAN LUIS P', truckIndex: 2, splits: [{ pallets: 42, piecesPerPallet: 30 }] },
      ],
    });
    expect(rows.map((r) => r.pieces)).toEqual([1400, 1400, 1260]);
  });
});

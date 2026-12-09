/**
 * GmDailySummary (Excel)
 * El cálculo del "Resumen del día" vive en `domain/shipping/GmDailySummary`; aquí queda solo la
 * exportación a Excel. Se vuelve a exportar todo para no cambiar los imports existentes.
 */

import { type DailySummary, type SummaryTotals } from '@domain/shipping/GmDailySummary';

export * from '@domain/shipping/GmDailySummary';

export async function exportGmDailySummaryWorkbookBlob(summary: DailySummary): Promise<Blob> {
  const { default: Excel } = await import('exceljs'); // se carga solo al exportar (pesa ~1 MB)
  const wb = new Excel.Workbook();
  const ws = wb.addWorksheet('Resumen del día');
  const headers = [
    'No. Parte',
    'Código EAS',
    'Lizhong P/N',
    'Descripción',
    'Piezas',
    'Pzs/Tarima',
    'Tarimas',
    'Precio unit.',
    'Importe',
    'Neto/pallet',
    'Bruto/pallet',
    'KG Neto',
    'KG Bruto',
    'Consecutivo',
    'Trailers',
  ];
  ws.columns = [14, 14, 16, 24, 10, 10, 9, 12, 14, 11, 11, 11, 11, 14, 9].map((width) => ({ width }));
  const thin = { style: 'thin' as const, color: { argb: 'FFCBD5E1' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  const title = ws.addRow([`Resumen del día — ${summary.date}`]);
  title.font = { bold: true, size: 14 };
  ws.addRow([]);

  const writeTotals = (label: string, t: SummaryTotals) => {
    const row = ws.addRow([
      label,
      '',
      '',
      '',
      t.pieces,
      '',
      t.missingPallets ? `${t.pallets}*` : t.pallets,
      '',
      t.missingPrice ? `${t.amount}*` : t.amount,
      '',
      '',
      t.missingNetKg ? `${t.netKg}*` : t.netKg,
      t.missingGrossKg ? `${t.grossKg}*` : t.grossKg,
      '',
      t.trailers,
    ]);
    row.font = { bold: true };
    row.eachCell((c) => {
      c.border = border;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    });
  };

  for (const d of summary.destinations) {
    const h = ws.addRow([
      `${d.gmDestination} (${d.realDestination})`,
      '',
      '',
      `${d.customer} · ${d.customerCode}`,
      '',
      '',
      '',
      '',
      `Consecutivos: ${d.invoices.join(', ')}`,
    ]);
    h.font = { bold: true, color: { argb: 'FF1E3A8A' } };
    const hr = ws.addRow(headers);
    hr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hr.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
      c.border = border;
    });
    for (const l of d.lines) {
      const row = ws.addRow([
        l.partCode,
        l.easCode,
        l.lizhongCode,
        l.description,
        l.pieces,
        l.piecesPerPallet,
        l.pallets,
        l.unitPrice,
        l.amount,
        l.netKgPerPallet,
        l.grossKgPerPallet,
        l.netKg,
        l.grossKg,
        l.invoiceNo,
        l.trailerQty || null,
      ]);
      row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
    }
    writeTotals(`Total ${d.gmDestination}`, d.totals);
    ws.addRow([]);
  }

  writeTotals('TOTAL DEL DÍA', summary.totals);
  if (summary.partsMissingData.length > 0) {
    ws.addRow([]);
    ws.addRow([
      `* Total parcial: falta precio/KG/tarimas en la lista de códigos para: ${summary.partsMissingData.join(', ')}`,
    ]).font = { italic: true, color: { argb: 'FFB45309' } };
  }

  ws.getColumn(8).numFmt = '#,##0.0000';
  for (const c of [9, 10, 11, 12, 13]) ws.getColumn(c).numFmt = '#,##0.00';
  for (const c of [5, 6, 7]) ws.getColumn(c).numFmt = '#,##0';

  const out = await wb.xlsx.writeBuffer();
  return new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

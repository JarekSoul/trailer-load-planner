import { expect, test, type Page } from '@playwright/test';

const SECCIONES = ['Planeador semanal', 'Reglas de llenado', 'Plan del día', 'Resumen del día', 'Documentación', 'Historial'];

const ymd = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

/** EDI DELJIT inventado: una planta de prueba con dos partes ficticias, para hoy y mañana. */
function ediInventado(): string {
  const hoy = new Date();
  const manana = new Date(hoy);
  manana.setDate(hoy.getDate() + 1);
  return [
    'DELJIT,PRUEBA',
    'Ship_To_Plant_Name,Part_Number,Forecast_Date,Forecast_Qty',
    `PLANTA PRUEBA,99999991,${ymd(hoy)}-0800,480`,
    `PLANTA PRUEBA,99999992,${ymd(manana)}-0800,240`,
  ].join('\r\n');
}

async function irA(page: Page, seccion: string) {
  await page.getByRole('button', { name: seccion }).first().click();
}

async function importarEdi(page: Page) {
  await page.getByRole('button', { name: 'EDI / CSV' }).click();
  await page.setInputFiles('input[type=file]', {
    name: 'edi_prueba.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(ediInventado(), 'utf8'),
  });
  await page.getByRole('button', { name: 'Aplicar al plan del día' }).click();
}

test.describe('humo de punta a punta', () => {
  test('carga y se puede navegar por todas las secciones sin errores', async ({ page }) => {
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(String(e)));
    await page.goto('/');
    for (const s of SECCIONES) {
      await irA(page, s);
      await expect(page.getByRole('button', { name: s }).first()).toBeVisible();
    }
    expect(errores).toEqual([]);
  });

  test('importar un EDI inventado llega al planeador semanal y sobrevive a recargar', async ({ page }) => {
    await page.goto('/');
    await importarEdi(page);
    await irA(page, 'Planeador semanal');
    await expect(page.getByText('PLANTA PRUEBA').first()).toBeVisible();

    await page.reload();
    await irA(page, 'Planeador semanal');
    await expect(page.getByText('PLANTA PRUEBA').first()).toBeVisible();
    const llaves = await page.evaluate(() => Object.keys(localStorage));
    expect(llaves).toEqual(expect.arrayContaining(['tlp.planState', 'tlp_catalog_parts_v1']));
  });

  test('Historial ofrece respaldo descargable con los datos guardados', async ({ page }) => {
    await page.goto('/');
    await importarEdi(page);
    await irA(page, 'Historial');
    const descarga = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Descargar respaldo' }).click();
    const archivo = await descarga;
    expect(archivo.suggestedFilename()).toMatch(/\.json$/i);
  });
});

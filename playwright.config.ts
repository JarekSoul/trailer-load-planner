import { defineConfig } from '@playwright/test';

/**
 * Prueba de humo de punta a punta, con datos inventados (no usa plantillas ni archivos reales).
 * Corre en tu PC con tu Chrome instalado:  npm run e2e
 * Levanta la app sola en el puerto 5173 (o usa la que ya esté corriendo).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1400, height: 900 },
    acceptDownloads: true,
  },
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});

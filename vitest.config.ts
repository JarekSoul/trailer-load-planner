import path from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Estas pruebas usan plantillas y archivos reales de embarque (no incluidos en el repo público).
// Con TLP_PRIVATE_FIXTURES=1 se corren si tienes tus propios archivos en templates/ y tests/fixtures/.
const PRIVATE_FIXTURE_TESTS = [
  'tests/infrastructure/ArlingtonTemplates.test.ts',
  'tests/infrastructure/AuburnTemplates.test.ts',
  'tests/infrastructure/BolSilao.test.ts',
  'tests/infrastructure/CiSilao.test.ts',
  'tests/infrastructure/CsvTemplateFiller.test.ts',
  'tests/infrastructure/GmCodeListSections.test.ts',
  'tests/infrastructure/FactoryZeroTemplates.test.ts',
  'tests/infrastructure/MultiPartTotals.test.ts',
  'tests/infrastructure/PackingListGenerator.test.ts',
  'tests/infrastructure/RamosTemplates.test.ts',
  'tests/infrastructure/SlpTemplates.test.ts',
  'tests/infrastructure/SpringhillTemplates.test.ts',
  'tests/infrastructure/TaggedTemplateFiller.test.ts',
  'tests/presentation/DocumentacionActiveAndDownloaded.test.tsx',
  'tests/presentation/DocumentacionBol.test.tsx',
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@domain': path.resolve(__dirname, 'src/domain'),
      '@application': path.resolve(__dirname, 'src/application'),
      '@infrastructure': path.resolve(__dirname, 'src/infrastructure'),
      '@presentation': path.resolve(__dirname, 'src/presentation'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: process.env.TLP_PRIVATE_FIXTURES ? configDefaults.exclude : [...configDefaults.exclude, ...PRIVATE_FIXTURE_TESTS],
    coverage: {
      provider: 'v8',
      include: ['src/domain/**/*.ts', 'src/application/**/*.ts'],
    },
  },
});

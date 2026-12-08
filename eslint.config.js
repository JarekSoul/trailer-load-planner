import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'coverage'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@application/*',
                '@infrastructure/*',
                '@presentation/*',
                '**/application/**',
                '**/infrastructure/**',
                '**/presentation/**',
                'react',
                'react-*',
                'zustand',
                'xlsx',
                '@dnd-kit/*',
                'lucide-react',
              ],
              message:
                'La capa domain/ debe mantenerse pura: no puede importar application, infrastructure, presentation ni librerías externas.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@infrastructure/*',
                '@presentation/*',
                '**/infrastructure/**',
                '**/presentation/**',
                'react',
                'react-*',
                'zustand',
                'xlsx',
                '@dnd-kit/*',
              ],
              message:
                'La capa application/ solo puede depender de domain/ y de sus propios puertos.',
            },
          ],
        },
      ],
    },
  },
);

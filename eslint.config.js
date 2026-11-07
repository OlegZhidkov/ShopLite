import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import syncTransactionCallback from './server/tools/eslint/sync-transaction-callback.ts';

const noAsyncMessage =
  'Repositories and the database layer are synchronous (Build Specification §7): no async functions or await.';

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/test-results/**',
      '**/playwright-report/**',
    ],
  },

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
    },
  },

  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['server/**/*.ts', 'e2e/**/*.ts'],
    languageOptions: { globals: globals.node },
  },

  // Transaction callbacks must be synchronous (targeted at runInTransaction calls only).
  {
    files: ['server/**/*.ts'],
    plugins: { shoplite: { rules: { 'sync-transaction-callback': syncTransactionCallback } } },
    rules: { 'shoplite/sync-transaction-callback': 'error' },
  },

  {
    files: ['server/src/repositories/**/*.ts', 'server/src/db/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: ':function[async=true]', message: noAsyncMessage },
        { selector: 'AwaitExpression', message: noAsyncMessage },
      ],
    },
  },

  {
    files: ['client/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
);

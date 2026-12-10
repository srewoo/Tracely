// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'release/**', 'eval/results/**', 'brag-output/**', 'store-assets/**', 'companion/.ranges.mjs', 'companion/.rank.mjs', 'companion/.judged.mjs'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts}'],
    rules: {
      // Underscore-prefixed names are deliberate discards (destructuring out a field, unused params).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_', ignoreRestSiblings: true }],
      // CLAUDE.md: never `any`; use unknown and narrow.
      '@typescript-eslint/no-explicit-any': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  { files: ['companion/**', 'shared/**', 'eval/**', 'scripts/**', '*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['extension/**'], languageOptions: { globals: { ...globals.browser, ...globals.webextensions } } },
);

// ESLint flat config. Type-aware rules are deliberately off: `tsc --noEmit` (strict) already runs
// in `npm run typecheck`, so this stays a fast syntactic pass — JS/TS recommended sets plus the
// React hooks rules for the shell.

import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  // The archived vanilla game under legacy/ is reference-only and is not linted.
  { ignores: ['dist', 'legacy', 'coverage', 'test-results', 'playwright-report', 'tests/visual/out', 'tests/balance/out', '.netlify', '.claude'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Match tsconfig's noUnusedLocals / noUnusedParameters: a leading underscore marks "unused on purpose".
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  { files: ['public/sw.js'], languageOptions: { globals: globals.serviceworker } },
  {
    // Tests, tooling scripts and config run in Node (the e2e specs also evaluate code in the page).
    files: ['tests/**', '*.config.{js,ts}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);

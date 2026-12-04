import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

// The backend (sim/) and shared code must run headless in Node or on a server.
const backendOnly = {
  'no-restricted-imports': ['error', {
    patterns: [
      { group: ['three', 'three/*'], message: 'The backend must not depend on three.js. Rendering belongs in client/.' },
      { group: ['**/client/**', '../client', '../../client'], message: 'The backend must not import from client/.' },
    ],
  }],
  'no-restricted-properties': ['error',
    { object: 'Math', property: 'random', message: 'Use the seeded rng in shared/rng.ts so matches replay exactly.' },
    { object: 'Date', property: 'now', message: 'The backend runs on ticks, not wall-clock time.' },
  ],
  'no-restricted-globals': ['error', 'window', 'document', 'performance', 'requestAnimationFrame', 'setTimeout', 'setInterval', 'navigator', 'localStorage'],
};

export default tseslint.config(
  { ignores: ['dist', 'legacy', 'node_modules', 'media'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  { files: ['client/**/*.ts'], languageOptions: { globals: globals.browser } },
  { files: ['sim/**/*.ts', 'shared/**/*.ts'], ignores: ['**/*.test.ts'], rules: backendOnly },
  { files: ['**/*.test.ts', 'vite.config.ts', 'eslint.config.js'], languageOptions: { globals: globals.node } },
  // Node scripts; page.evaluate callbacks inside them run in the browser.
  { files: ['tools/**/*.mjs'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
);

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
  // client/engine/legacy is the legacy renderer, kept as-is while it is moved into typed modules.
  { ignores: ['dist', 'legacy', 'node_modules', 'media', 'client/engine/legacy', '.claude'] },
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
  { files: ['**/*.test.ts', 'vite.config.ts', 'eslint.config.js', 'tools/**/*.ts'], languageOptions: { globals: globals.node } },
  // The game server runs the backend in Node; like the backend, it never imports the frontend.
  {
    files: ['server/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: { 'no-restricted-imports': ['error', { patterns: [{ group: ['**/client/**', '../client'], message: 'The server must not import from client/.' }] }] },
  },
  // Node scripts; page.evaluate callbacks inside them run in the browser.
  { files: ['tools/**/*.mjs'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
);

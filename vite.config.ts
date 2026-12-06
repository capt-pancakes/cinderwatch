import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { legacyEngine } from './tools/legacy-engine-plugin.ts';

// One self-contained dist/index.html that works from file:// with no network.
export default defineConfig({
  base: './',
  plugins: [legacyEngine('client/engine/legacy'), viteSingleFile()],
  build: { outDir: 'dist', target: 'es2022', assetsInlineLimit: Infinity, reportCompressedSize: false },
  test: {
    include: ['shared/**/*.test.ts', 'sim/**/*.test.ts', 'server/**/*.test.ts', 'client/**/*.test.ts'],
    environment: 'node',
  },
});

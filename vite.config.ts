import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained dist/index.html that works from file:// with no network.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: { outDir: 'dist', target: 'es2022', assetsInlineLimit: Infinity, reportCompressedSize: false },
  test: {
    include: ['shared/**/*.test.ts', 'sim/**/*.test.ts', 'client/**/*.test.ts'],
    environment: 'node',
  },
});

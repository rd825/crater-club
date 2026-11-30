/// <reference types="vitest/config" />
// Weapon balance run (`npm run balance`). Separate from the unit suite in vite.config.ts: it plays
// hundreds of headless opening rounds, takes many minutes, and writes a report instead of asserting.
import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@engine': fileURLToPath(new URL('./src/engine', import.meta.url)),
      '@data': fileURLToPath(new URL('./src/data', import.meta.url)),
      '@render': fileURLToPath(new URL('./src/render', import.meta.url)),
      '@game': fileURLToPath(new URL('./src/game', import.meta.url)),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/balance/**/*.balance.ts'],
    // One weapon is one test (seeds x 4 shots); the whole file runs for tens of minutes.
    testTimeout: 3_600_000,
    hookTimeout: 3_600_000,
    reporters: ['verbose'],
  },
});

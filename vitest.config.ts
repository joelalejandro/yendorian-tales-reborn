import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [
    preact({
      prefreshEnabled: false,
      devToolsEnabled: false,
    }),
  ],
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: ['tests/e2e/**', 'node_modules/**', 'dist/**'],
  },
});

import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  define: { __NEXO_VERSION__: JSON.stringify('0.0.0-test') },
  test: { include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.{ts,tsx}'], environment: 'node', maxConcurrency: 10 },
});

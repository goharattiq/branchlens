import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['host/test/**/*.test.ts', 'extension/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    testTimeout: 20000,
  },
});

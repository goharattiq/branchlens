import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['host/test/**/*.test.ts', 'extension/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    environmentMatchGlobs: [['extension/test/**', 'jsdom']],
    testTimeout: 20000,
  },
});

import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

/**
 * The github.com content script, built on its own as one classic (IIFE) script: content scripts
 * can't load ES modules, so it must never share a chunk with the extension pages. Runs after the
 * main build (extension/vite.config.mts) and writes next to it in dist/.
 */
export default defineConfig({
  root,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    copyPublicDir: false,
    lib: {
      entry: resolve(root, 'src/github/content.ts'),
      formats: ['iife'],
      name: 'BranchLensGitHub',
      fileName: () => 'github.js',
    },
  },
});

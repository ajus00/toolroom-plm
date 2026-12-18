import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const project = JSON.parse(readFileSync(new URL('../project.json', import.meta.url), 'utf8'));

// One static build serves the website and is embedded in the desktop program.
// base './' keeps every asset path relative, so it works from any sub-folder.
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(project.version),
    __APP_NAME__: JSON.stringify(project.name),
    __APP_REPO__: JSON.stringify(project.repo),
    __APP_SITE__: JSON.stringify(project.website),
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2500,
    sourcemap: false,
  },
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 60000,
  },
});

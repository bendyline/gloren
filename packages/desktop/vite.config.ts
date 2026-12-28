import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { type Plugin, defaultClientConditions, defineConfig } from 'vite';

/**
 * Deletes what earlier builds left, once the new page is there. Vite would empty the folder before
 * it starts, and a window that is open meanwhile would reload into nothing.
 */
function deleteOldAssets(): Plugin {
  return {
    name: 'gloren-delete-old-assets',
    async writeBundle({ dir }, bundle) {
      if (!dir) return;
      const assets = join(dir, 'assets');
      const old = (await readdir(assets)).filter((name) => !(`assets/${name}` in bundle));
      await Promise.all(old.map((name) => rm(join(assets, name), { force: true })));
    },
  };
}

const page = (name: string) => resolve(import.meta.dirname, 'src/renderer', name);

export default defineConfig({
  root: 'src/renderer',
  plugins: [react(), deleteOldAssets()],
  resolve: {
    conditions: ['@bendyline/source', ...defaultClientConditions],
    // One copy of each, whichever package asks.
    dedupe: ['react', 'react-dom'],
    // squisq draws diagrams with it. The interface shows their text, and leaves out 3 MB of code.
    alias: { mermaid: page('no-mermaid.ts') },
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: false,
    target: 'chrome150',
    // Inlined assets would need a looser content policy.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { index: page('index.html'), status: page('status.html'), card: page('card.html') },
    },
  },
});

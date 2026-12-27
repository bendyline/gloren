import { type Options, defineConfig } from 'tsup';

const shared: Options = {
  platform: 'node',
  target: 'node24',
  // Gezel loads its engine parts by name, so it stays a package of its own. Its app kit has none.
  external: ['electron', /^@bendyline\/gezel(?!-app-kit)/],
  noExternal: [/^@bendyline\/gloren/, /^@bendyline\/gezel-app-kit/, 'zod'],
  clean: true,
  // `node:sqlite` has no name without its prefix.
  removeNodeProtocol: false,
  // Bundle workspace packages from source, so this never sees a stale build.
  esbuildOptions(options) {
    options.conditions = ['@bendyline/source'];
  },
};

export default defineConfig([
  {
    ...shared,
    // The index of pages works in a thread, which starts from a file of its own.
    entry: { main: 'src/main/main.ts', 'search-thread': 'src/main/search-thread.ts' },
    outDir: 'dist/main',
    format: ['esm'],
    tsconfig: 'tsconfig.main.json',
  },
  {
    ...shared,
    entry: { preload: 'src/preload/preload.ts' },
    outDir: 'dist/preload',
    // Sandboxed preloads must be a single CommonJS file.
    format: ['cjs'],
    splitting: false,
    outExtension: () => ({ js: '.cjs' }),
    tsconfig: 'tsconfig.preload.json',
  },
  {
    ...shared,
    entry: { reader: 'src/page/reader.ts' },
    outDir: 'dist/page',
    platform: 'browser',
    target: 'chrome150',
    // `page-text.ts` hands it to a page as text, and calls it by this name.
    format: ['iife'],
    globalName: 'glorenReader',
    splitting: false,
    outExtension: () => ({ js: '.js' }),
    tsconfig: 'tsconfig.page.json',
  },
]);

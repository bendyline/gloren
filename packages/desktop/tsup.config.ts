import { type Options, defineConfig } from 'tsup';

/** What runs inside pages. `page-text.ts` hands it to them as text, and calls it by its name. */
const forPages = (file: string, globalName: string): Options => ({
  ...shared,
  entry: { [file]: `src/page/${file}.ts` },
  // Each cleans its folder first, so each has its own.
  outDir: `dist/${file}`,
  platform: 'browser',
  target: 'chrome150',
  format: ['iife'],
  globalName,
  splitting: false,
  outExtension: () => ({ js: '.js' }),
  tsconfig: 'tsconfig.page.json',
});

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
    // The index of pages and the notebook work in threads, which start from files of their own.
    entry: {
      main: 'src/main/main.ts',
      'search-thread': 'src/main/search-thread.ts',
      'notebook-thread': 'src/main/notebook-thread.ts',
    },
    outDir: 'dist/main',
    format: ['esm'],
    tsconfig: 'tsconfig.main.json',
  },
  {
    ...shared,
    entry: { preload: 'src/preload/preload.ts', card: 'src/preload/card.ts' },
    outDir: 'dist/preload',
    // Each sandboxed preload must be a single CommonJS file.
    format: ['cjs'],
    splitting: false,
    outExtension: () => ({ js: '.cjs' }),
    tsconfig: 'tsconfig.preload.json',
  },
  forPages('reader', 'glorenReader'),
  // Its own file, as it is large and only needed when the person remembers a page.
  forPages('capture', 'glorenCapture'),
]);

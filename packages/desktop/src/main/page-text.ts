import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EntryRule } from '@bendyline/gloren';
import type { WebContents } from 'electron';
import type { PageCapture, PageFacts } from '../page/capture.ts';
import type { PageRead } from '../page/reader.ts';
import type { PageRules } from './entry-rules.ts';

/** Any world but the page's own (0) and Electron's (999). The page cannot see or change what runs here. */
const WORLD = 1207;
const LONGEST = 2_000_000;

/** The part of a page that is there to be read: its article if it marks one, else all of it. */
const READ = `(() => {
  const whole = document.body?.innerText ?? '';
  let best = '';
  for (const part of document.querySelectorAll('article, main, [role="main"]')) {
    const text = part.innerText ?? '';
    if (text.length > best.length) best = text;
  }
  // A page may mark only a teaser as its article.
  const text = best.length > 500 || best.length * 2 > whole.length ? best : whole;
  return text.replace(/[ \\t\\u00a0]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, ${LONGEST});
})()`;

const COUNTED = 300_000;
const DESCRIBE = `(async () => {
  const meta = (...names) => {
    for (const name of names) {
      const found = document.querySelector(\`meta[name="\${name}" i], meta[property="\${name}" i]\`);
      const text = found?.content?.trim();
      if (text) return text.slice(0, 1000);
    }
    return null;
  };
  const text = ${READ}.slice(0, ${COUNTED});
  let words = 0;
  for (const part of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
    if (part.isWordLike) words += 1;
  }
  const { usage } = (await navigator.storage?.estimate?.().catch(() => null)) ?? {};
  return {
    kind: meta('og:type'),
    description: meta('description', 'og:description'),
    author: meta('author', 'article:author', 'parsely-author'),
    published: meta('article:published_time', 'date', 'dc.date', 'parsely-pub-date'),
    language: document.documentElement.lang,
    words,
    usage,
  };
})()`;

const run = (contents: WebContents, code: string): Promise<unknown> =>
  contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);

export async function pageText(contents: WebContents): Promise<string> {
  const text = await run(contents, READ);
  return typeof text === 'string' ? text : '';
}

/** What the page says about itself, unchecked. Nothing when it does not answer soon, as while it hangs. */
export async function pageDescription(contents: WebContents): Promise<Record<string, unknown>> {
  const late = new Promise<null>((done) => setTimeout(done, 3_000, null));
  const found = await Promise.race([run(contents, DESCRIBE).catch(() => null), late]);
  return typeof found === 'object' && found !== null ? (found as Record<string, unknown>) : {};
}

const codes = new Map<string, string>();
/** What `src/page` was built into. */
function codeOf(name: 'reader' | 'capture'): string {
  const known = codes.get(name);
  if (known !== undefined) return known;
  const code = readFileSync(join(import.meta.dirname, '..', name, `${name}.js`), 'utf8');
  codes.set(name, code);
  return code;
}
const readerCode = (): string => codeOf('reader');

/** A value as code. Unlike an object literal, `JSON.parse` gives `__proto__` no meaning. */
const literal = (value: unknown): string => `JSON.parse(${JSON.stringify(JSON.stringify(value))})`;

/** Null when it throws, as when the page left meanwhile, or takes longer. A page that hangs never answers. */
export async function soon<T>(answer: Promise<T>, longest: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(done, longest, null);
  });
  const found = await Promise.race([answer.catch(() => null), late]);
  clearTimeout(timer);
  return found;
}

export interface PageLook extends PageRead {
  /** What the rules found, unchecked. Null without a rule. */
  readonly entries: unknown;
  readonly account: unknown;
}

/**
 * Read a page as Markdown, once it has loaded and stays the same for `quiet`
 * milliseconds, or after `longest`, and what the rules find on it. Null when
 * there is nothing to read, or when the page left meanwhile.
 */
export async function readPage(
  contents: WebContents,
  { quiet, longest }: { readonly quiet: number; readonly longest: number },
  rules: PageRules,
): Promise<PageLook | null> {
  const entries = rules.entries ? `glorenReader.readEntries(${literal(rules.entries)})` : 'null';
  const account = rules.account ? `glorenReader.readPlace(${literal(rules.account.name)})` : 'null';
  const code = `${readerCode()}
;glorenReader.settled(${quiet}, ${longest}).then(() => {
  const read = glorenReader.read();
  return read && { ...read, entries: ${entries}, account: ${account} };
})`;
  return (await soon(run(contents, code), longest + 5_000)) as PageLook | null;
}

/** What a rule finds on a page as it is now, unchecked. */
export function listEntries(contents: WebContents, rule: EntryRule): Promise<unknown> {
  const code = `${readerCode()};glorenReader.readEntries(${literal(rule)})`;
  return soon(run(contents, code), 5_000);
}

/** What a rule found on the page since the last call, unchecked. The page has to be read first. */
export function gatherEntries(contents: WebContents, rule: EntryRule): Promise<unknown> {
  const code = `globalThis.glorenReader?.gather(${literal(rule)})`;
  return soon(run(contents, code), 5_000);
}

/** The entry that a page is about, with all of its text and its pictures, unchecked. */
export function pickPageEntry(contents: WebContents, rule: EntryRule): Promise<unknown> {
  const code = `${readerCode()};glorenReader.pickPageEntry(${literal(rule)})`;
  return soon(run(contents, code), 5_000);
}

/** Follow from now on what the person likes on a page. */
export async function followMarks(contents: WebContents, rule: EntryRule): Promise<void> {
  await soon(run(contents, `${readerCode()};glorenReader.followMarks(${literal(rule)})`), 5_000);
}

/** What the person liked since the last call, and what they took back, unchecked. */
export const marksSince = (contents: WebContents): Promise<unknown> =>
  soon(run(contents, 'globalThis.glorenReader?.marksSince()'), 5_000);

/** What a page says about itself, for a note about it. Null when it does not answer. */
export const pageFacts = (contents: WebContents): Promise<PageFacts | null> =>
  soon(
    run(contents, `${codeOf('capture')};glorenCapture.facts()`),
    2_000,
  ) as Promise<PageFacts | null>;

/** What there is to read on a page, as HTML, and its pictures, for which it may take `longest`. */
export const capturePage = (contents: WebContents, longest: number): Promise<PageCapture | null> =>
  soon(
    run(contents, `${codeOf('capture')};glorenCapture.capture(${longest})`),
    longest + 5_000,
  ) as Promise<PageCapture | null>;

/** Leave only one entry in the window of a stored copy. Returns where it is there, unchecked. */
export function carveEntry(contents: WebContents, rule: EntryRule, id: string): Promise<unknown> {
  const code = `${readerCode()};glorenReader.carve(${literal(rule)}, ${literal(id)})`;
  return soon(run(contents, code), 5_000);
}

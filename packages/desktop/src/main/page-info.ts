import { type PageInfo, isWebUrl, originOf } from '@bendyline/gloren';
import { type WebContents, app } from 'electron';
import { pageDescription } from './page-text.ts';
import type { Space } from './space.ts';

/** Fewer words than this are a menu or a caption, and nothing to read. */
const FEWEST_WORDS = 200;

type Claims = Pick<PageInfo, 'description' | 'author' | 'publishedAt' | 'language' | 'words'> & {
  readonly storedBytes: number | null;
};

/** Check what a page says about itself, which can be anything, and keep what makes sense. */
export function parseClaims(said: Record<string, unknown>, now = Date.now()): Claims {
  const text = (value: unknown, longest: number) => {
    if (typeof value !== 'string') return null;
    const plain = value.replace(/[\s\p{C}]+/gu, ' ').trim();
    return plain.length > longest ? `${plain.slice(0, longest).trimEnd()}…` : plain || null;
  };
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

  const author = text(said.author, 100);
  const published = typeof said.published === 'string' ? Date.parse(said.published) : Number.NaN;
  let language: string | null = null;
  try {
    language = Intl.getCanonicalLocales(text(said.language, 40) ?? [])[0] ?? null;
  } catch {
    // Not a language.
  }
  const words = count(said.words);
  const isVideo = typeof said.kind === 'string' && said.kind.startsWith('video');
  return {
    description: text(said.description, 400),
    // Many sites give the address of a profile instead of a name.
    author: author && !isWebUrl(author) ? author : null,
    publishedAt: published > 0 && published <= now + 86_400_000 ? published : null,
    language,
    words: words !== null && words >= FEWEST_WORDS && !isVideo ? words : null,
    storedBytes: count(said.usage),
  };
}

/** All that Gloren knows about the page in a tab. Null for one that is not from the web. */
export async function pageInfo(contents: WebContents, space: Space): Promise<PageInfo | null> {
  const url = contents.getURL();
  const origin = originOf(url);
  if (!origin) return null;
  const [said, cookies] = await Promise.all([
    pageDescription(contents),
    space.session.cookies.get({ url }),
  ]);
  if (contents.isDestroyed()) return null;
  const process = contents.getOSProcessId();
  const memory = app.getAppMetrics().find(({ pid }) => pid === process)?.memory;
  const kilobytes = memory?.privateBytes ?? memory?.workingSetSize;
  return {
    url,
    ...parseClaims(said),
    visits: space.store?.getVisits(url) ?? null,
    memoryBytes: kilobytes ? kilobytes * 1024 : null,
    cookies: cookies.length,
    decisions: space.decisions(origin),
  };
}

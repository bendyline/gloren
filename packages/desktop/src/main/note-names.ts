import { createHash } from 'node:crypto';
import { pageAddress, siteName } from '@bendyline/gloren';

// How a note is known. Apart from the rest, which needs a lot to understand Markdown.

/** A few characters that stand for a text. */
export const hash = (text: string, length: number): string =>
  createHash('sha256').update(text).digest('hex').slice(0, length);

/** The same for every way to a page, on every computer. */
export function pageNoteId(url: string): string | null {
  const address = pageAddress(url);
  return address && `${siteName(address)}/page/${hash(address, 8)}`;
}

export const entryNoteId = (site: string, kind: string, id: string): string =>
  `${site}/${kind}/${id.replace(/[\s\p{C}]/gu, '')}`;

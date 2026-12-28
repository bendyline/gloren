import { createHash } from 'node:crypto';
import { pageAddress, siteName } from '@bendyline/gloren';

// How a note is known. Apart from the rest, which needs a lot to understand Markdown.

/** What a note is called until the person calls it something. */
export const UNNAMED = 'New note';

/** When a day begins for the person, as in `2024-03-01`. NaN for anything else. */
export const startOfDay = (day: string): number =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00`) : Number.NaN;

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

/** The id of the note about somebody, whether or not there is one. `author` is as in an address. */
export const personNoteId = (site: string, author: string): string =>
  entryNoteId(site, 'person', author);

/** The site and the name in such an id. Null for the id of another note. */
export function personIn(id: string): { readonly site: string; readonly author: string } | null {
  const [, site, author] = /^([^/]+)\/person\/(.+)$/.exec(id) ?? [];
  return site && author ? { site, author } : null;
}

/** The site that a note belongs to, whichever of its hosts it was seen on. */
export const siteOfNote = (id: string): string => id.split('/', 1)[0] ?? '';

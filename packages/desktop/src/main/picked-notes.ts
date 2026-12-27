import type { EntryRule } from '@bendyline/gloren';
import type { WebContents } from 'electron';
import type { PictureName } from '../page/dom.ts';
import type { PickedEntry } from './entry-rules.ts';
import type { LoadedPicture } from './note-content.ts';
import type { NewNote } from './note-file.ts';
import { entryNoteId } from './note-names.ts';
import type { PageArchive } from './page-archive.ts';
import { takeFiles } from './page-copy.ts';
import { soon } from './page-text.ts';

const LONGEST_TITLE = 80;
const PICTURES_MS = 20_000;

const wordOf = (value: string | number | undefined): string | null =>
  typeof value === 'string' && value ? value : null;

/** A post has no title, so its first words are one. */
export function titleOf({ id, fields }: PickedEntry): string {
  const said =
    wordOf(fields.title) ??
    wordOf(fields.text)
      ?.split('\n')
      .find((line) => line.trim());
  if (!said) return `${wordOf(fields.name) ?? wordOf(fields.author) ?? 'Somebody'}, ${id}`;
  const line = said.replace(/\s+/g, ' ').trim();
  if (line.length <= LONGEST_TITLE) return line;
  const start = line.slice(0, LONGEST_TITLE);
  const end = start.lastIndexOf(' ');
  return `${start.slice(0, end > LONGEST_TITLE / 2 ? end : LONGEST_TITLE).trimEnd()}…`;
}

/** What an entry of a page is as a note. `page` is where it was seen, if it has no address of its own. */
export function entryNote(entry: PickedEntry, { site, kind }: EntryRule, page: string): NewNote {
  const { url, author, name, to, at } = entry.fields;
  return {
    id: entryNoteId(site, kind, entry.id),
    kind: 'post',
    title: titleOf(entry),
    source: wordOf(url) ?? page,
    author: wordOf(author),
    name: wordOf(name),
    to: wordOf(to),
    publishedAt: typeof at === 'number' ? at : null,
  };
}

/** Pictures that a page shows, as it has them. Nothing goes over the network. */
export async function picturesFrom(
  contents: WebContents,
  archive: PageArchive,
  pictures: readonly PictureName[],
): Promise<LoadedPicture[]> {
  if (pictures.length === 0) return [];
  const files = (await soon(takeFiles(contents, archive), PICTURES_MS)) ?? [];
  const bodies = new Map(files.map(({ url, body }) => [url, body]));
  return pictures.flatMap(({ url, savedAs }) => {
    const body = bodies.get(savedAs) ?? bodies.get(url);
    return body ? [{ url, body }] : [];
  });
}

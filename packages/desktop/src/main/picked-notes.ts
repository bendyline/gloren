import { type EntryRule, profileAt } from '@bendyline/gloren';
import type { WebContents } from 'electron';
import type { PictureName } from '../page/dom.ts';
import type { PickedEntry } from './entry-rules.ts';
import type { LoadedPicture } from './note-content.ts';
import type { NewNote } from './note-file.ts';
import { entryNoteId, personNoteId } from './note-names.ts';
import type { NotebookHost } from './notebook-host.ts';
import type { PageArchive } from './page-archive.ts';
import { takeFiles } from './page-copy.ts';
import { soon } from './page-text.ts';

const LONGEST_TITLE = 80;
const PICTURES_MS = 20_000;

const wordOf = (value: string | number | undefined): string | null =>
  typeof value === 'string' && value ? value : null;

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Most posts have no title, so their first words are one. */
export function titleOf({ id, fields }: PickedEntry): string {
  const said =
    wordOf(fields.title) ??
    wordOf(fields.text)
      ?.split('\n')
      .find((line) => line.trim());
  if (!said) return `${wordOf(fields.name) ?? wordOf(fields.author) ?? 'Somebody'}, ${id}`;
  const line = plain(said);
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

/** Who wrote an entry, as a note. Null when the page does not say it. */
export function personNote({ fields }: PickedEntry, { site, profile }: EntryRule): NewNote | null {
  const author = wordOf(fields.author);
  if (!author) return null;
  const name = wordOf(fields.name);
  // Without a time, two computers write the same file.
  return {
    id: personNoteId(site, author),
    kind: 'person',
    title: name ?? author,
    source: profile ? profileAt(profile, author) : undefined,
    author,
    name,
  };
}

/** What `keepEntry` needs of the pictures on the page. */
export const picturesOf = ({ pictures, face }: PickedEntry): readonly PictureName[] =>
  face ? [...pictures, face] : pictures;

/** Put an entry into the notebook, and beside it who wrote it. */
export async function keepEntry(
  notebook: NotebookHost,
  note: NewNote,
  entry: PickedEntry,
  rule: EntryRule,
  loaded: readonly LoadedPicture[],
): Promise<void> {
  const { fields, pictures, face } = entry;
  const title = wordOf(fields.title);
  // The note has the title already, if that is not too long for one.
  const isCut = title !== null && plain(title).length > LONGEST_TITLE;
  const text = [isCut && title, wordOf(fields.text)].filter(Boolean).join('\n\n');
  await notebook.keep(note, { kind: 'post', text, pictures }, loaded);
  const about = personNote(entry, rule);
  if (!about) return;
  // Without their picture there is nothing to save yet, and the next of their posts may bring it.
  const faces = loaded.filter(({ url }) => url === face?.url);
  const shown = faces.map(({ url }) => ({ url, alt: about.title }));
  await notebook.keep(about, faces[0] ? { kind: 'post', text: '', pictures: shown } : null, faces);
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

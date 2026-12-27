import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  LiveIndex,
  type LiveSearchHit,
  markdownChunksByCharacters,
} from '@bendyline/gezel-retrieval';
import {
  type Counted,
  type FoundNote,
  type FoundNotes,
  type NoteHead,
  type NoteKind,
  type NoteLookup,
  type NoteQuery,
  type NotesFound,
  isUnder,
  siteName,
} from '@bendyline/gloren';
import { extractPlainText, parseMarkdown } from '@bendyline/squisq/markdown';
import { searchWords } from './live-search.ts';
import { type NoteText, readNote } from './note-file.ts';
import { pageNoteId } from './note-names.ts';
import { around } from './page-index.ts';

export const NOTEBOOK_INDEX = 'notebook.sqlite';
/** What a row and a document are made of. When that changes, all are made again. */
const FORMAT = 1;

const TABLES = `
  CREATE TABLE facts (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE notes (
    file TEXT PRIMARY KEY, id TEXT NOT NULL,
    -- Of several files with one id, only one is shown.
    is_main INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL, title TEXT NOT NULL, source TEXT, site TEXT, author TEXT, name TEXT,
    published INTEGER, saved_at INTEGER NOT NULL,
    remembered INTEGER, liked INTEGER, unliked INTEGER,
    tags TEXT NOT NULL, own TEXT NOT NULL, saved TEXT NOT NULL, picture TEXT, pictures TEXT NOT NULL,
    hash TEXT NOT NULL, mtime REAL NOT NULL, size INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX notes_by_id ON notes (id);
  CREATE INDEX notes_by_source ON notes (source);
  CREATE INDEX notes_by_time ON notes (saved_at DESC);`;

const PAGE_SIZE = 50;
/** More notes than an answer to a model has room for. */
const FOR_AI = 15;
const TEXTS_PER_NOTE = 2;
/** Whoever asks about one page wants more of it. */
const TEXTS_PER_NAMED_NOTE = 6;
const LONGEST_TEXT = 700;
const HITS = 200;
/** The index looks at 800 passages for each hit that one document may have. */
const PASSAGES_PER_HIT = 4 * HITS;
/** What the person wrote themselves says more about what they look for. */
const OWN_COUNTS = 1.5;

const LONGEST_HEAD = 400;
const PICTURE = /!\[(?:[^\]\\]|\\.)*\]\(<?([^)\s>]+)/g;

type Row = Record<string, unknown>;
type Value = string | number | null;

/** What tells whether a file changed since it was read. */
export interface FileState {
  readonly mtime: number;
  readonly size: number;
}

/** A page that the person remembered, for the bookmarks. */
export interface RememberedPage {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly at: number;
}

export const versionOf = (text: string): string =>
  createHash('sha256').update(text).digest('base64url').slice(0, 22);

/** What the person wrote, and what others did, are two documents, so that a hit says which it is. */
const ownDocument = (file: string): string => `o/${file}`;
const savedDocument = (file: string): string => `s/${file}`;
const isOwn = (path: string): boolean => path.startsWith('o/');
const fileOf = (path: string): string => path.slice(2);

/** The beginning of a Markdown text, as people read it. */
function headOf(markdown: string): string {
  const blocks = parseMarkdown(markdown.slice(0, LONGEST_HEAD * 4)).children;
  const text = blocks
    .map((block) => extractPlainText(block))
    .join('\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
  return text.length > LONGEST_HEAD ? `${text.slice(0, LONGEST_HEAD).trimEnd()}…` : text;
}

const picturesIn = (markdown: string): string[] =>
  [...markdown.matchAll(PICTURE)].flatMap(([, url = '']) => (/^[a-z]+:/i.test(url) ? [] : [url]));

/**
 * What is in the files of the notebook, to list and find them quickly. It is made from the files
 * alone, and can be deleted at any time. All of it blocks, so it belongs into a thread.
 */
export class NotebookIndex {
  readonly #db: DatabaseSync;
  readonly #index: LiveIndex;
  /** Goes up with everything that a list of notes could show. */
  changes = 0;

  constructor(path: string, folder: string) {
    this.#db = new DatabaseSync(path, { timeout: 2_000 });
    try {
      this.#db.exec(
        'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;',
      );
      const format = Number(this.#one('PRAGMA user_version')?.user_version);
      if (format !== FORMAT) {
        this.#db.exec('DROP TABLE IF EXISTS facts; DROP TABLE IF EXISTS notes;');
        this.#db.exec(`BEGIN; ${TABLES} PRAGMA user_version = ${FORMAT}; COMMIT;`);
      }
      this.#index = LiveIndex.open(this.#db, {
        chunking: markdownChunksByCharacters(),
        appVersion: `gloren-notebook@${FORMAT}`,
      });
      // The two only change together, unless one of them was made anew.
      const documents = new Set(this.#index.manifest().map(({ path }) => fileOf(path)));
      const isWhole = this.files().size === documents.size;
      if (!isWhole || this.#one('SELECT value FROM facts')?.value !== folder) this.#clear();
      this.belongTo(folder);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  #one(sql: string, ...values: Value[]): Row | undefined {
    return this.#db.prepare(sql).get(...values) as Row | undefined;
  }
  #all(sql: string, ...values: Value[]): Row[] {
    return this.#db.prepare(sql).all(...values) as Row[];
  }
  #run(sql: string, ...values: Value[]): void {
    this.#db.prepare(sql).run(...values);
  }

  #clear(): void {
    this.#index.clear();
    this.#db.exec('DELETE FROM notes; DELETE FROM facts;');
    this.changes += 1;
  }

  /** The same files are in another folder now. */
  belongTo(folder: string): void {
    this.#run("INSERT OR REPLACE INTO facts VALUES ('folder', ?)", folder);
  }

  // Following the files

  files(): Map<string, FileState> {
    return new Map(
      this.#all('SELECT file, mtime, size FROM notes').map((row) => [
        String(row.file),
        { mtime: Number(row.mtime), size: Number(row.size) },
      ]),
    );
  }

  get size(): number {
    return Number(this.#one('SELECT COUNT(*) AS count FROM notes WHERE is_main')?.count);
  }

  put(file: string, text: string, { mtime, size }: FileState, madeAt = mtime): void {
    const hash = versionOf(text);
    const before = this.#one('SELECT id, hash FROM notes WHERE file = ?', file);
    if (before?.hash === hash) {
      this.#run('UPDATE notes SET mtime = ?, size = ? WHERE file = ?', mtime, size, file);
      return;
    }
    const note = readNote(text);
    const id = note.id ?? `file/${file}`;
    const title = note.title ?? (/([^/]+)\.\w+$/.exec(file)?.[1] || file);
    const site = note.source && siteName(note.source);
    const pictures = [...picturesIn(note.own), ...picturesIn(note.saved ?? '')];
    const isNote = note.kind === 'note';
    this.#index.transaction(() => {
      this.#index.upsert({
        path: ownDocument(file),
        version: hash,
        title: [isNote && title, ...note.tags].filter(Boolean).join(' · '),
        body: note.own,
      });
      this.#index.upsert({
        path: savedDocument(file),
        version: hash,
        title: isNote ? '' : [title, note.name, note.author, site].filter(Boolean).join(' · '),
        body: note.saved ?? '',
      });
      this.#run(
        `INSERT OR REPLACE INTO notes (file, id, kind, title, source, site, author, name, published,
           saved_at, remembered, liked, unliked, tags, own, saved, picture, pictures, hash, mtime, size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...[file, id, note.kind, title, note.source, site, note.author, note.name],
        ...[note.publishedAt, savedAt(note, madeAt), note.rememberedAt, note.likedAt],
        ...[note.unlikedAt, JSON.stringify(note.tags), headOf(note.own), headOf(note.saved ?? '')],
        ...[pictures[0] ?? null, JSON.stringify(pictures.map(nameOf)), hash, mtime, size],
      );
      for (const one of new Set([id, before?.id])) if (one) this.#chooseMain(String(one));
    });
    this.changes += 1;
  }

  remove(file: string): void {
    const row = this.#one('SELECT id FROM notes WHERE file = ?', file);
    if (!row) return;
    this.#index.transaction(() => {
      this.#index.remove(ownDocument(file));
      this.#index.remove(savedDocument(file));
      this.#run('DELETE FROM notes WHERE file = ?', file);
      this.#chooseMain(String(row.id));
    });
    this.changes += 1;
  }

  /** A sync service adds something to the name of a copy, so the shortest name is the first file. */
  #chooseMain(id: string): void {
    this.#run(
      `UPDATE notes SET is_main = file =
         (SELECT file FROM notes WHERE id = ?1 ORDER BY LENGTH(file), file LIMIT 1) WHERE id = ?1`,
      id,
    );
  }

  // Single notes

  head(id: string): NoteHead | null {
    const row = this.#one('SELECT * FROM notes WHERE id = ? AND is_main', id);
    return row ? this.#headOf(row) : null;
  }

  /** The note of a page, or else one of something that has its address, such as a post. */
  idOfPage(address: string): string | null {
    const row = this.#one(
      'SELECT id FROM notes WHERE is_main AND (id = ?1 OR source = ?2) ORDER BY id = ?1 DESC LIMIT 1',
      pageNoteId(address),
      address,
    );
    return row ? String(row.id) : null;
  }

  /** All files of a note, the one that counts first. */
  filesOf(id: string): string[] {
    return this.#all('SELECT file FROM notes WHERE id = ? ORDER BY is_main DESC, file', id).map(
      ({ file }) => String(file),
    );
  }

  /** The names of pictures that only these files show. */
  picturesOnlyIn(files: readonly string[]): string[] {
    const among = JSON.stringify(files);
    return this.#all(
      `SELECT DISTINCT value AS name FROM notes, json_each(pictures)
         WHERE file IN (SELECT value FROM json_each(?1))
       EXCEPT SELECT value FROM notes, json_each(pictures)
         WHERE file NOT IN (SELECT value FROM json_each(?1))`,
      among,
    ).map(({ name }) => String(name));
  }

  remembered(): RememberedPage[] {
    return this.#all(
      `SELECT id, source, title, remembered FROM notes
       WHERE is_main AND remembered IS NOT NULL AND source IS NOT NULL ORDER BY remembered`,
    ).map((row) => ({
      id: String(row.id),
      url: String(row.source),
      title: String(row.title),
      at: Number(row.remembered),
    }));
  }

  #headOf(row: Row): NoteHead {
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    const time = (value: unknown) => (typeof value === 'number' ? value : null);
    const id = String(row.id);
    return {
      id,
      kind: row.kind as NoteKind,
      title: String(row.title),
      source: text(row.source),
      site: text(row.site),
      author: text(row.author),
      name: text(row.name),
      publishedAt: time(row.published),
      savedAt: Number(row.saved_at),
      rememberedAt: time(row.remembered),
      likedAt: time(row.liked),
      unlikedAt: time(row.unliked),
      tags: JSON.parse(String(row.tags)) as string[],
      own: String(row.own),
      saved: String(row.saved),
      picture: text(row.picture),
      file: String(row.file),
      copies: this.filesOf(id).slice(1),
    };
  }

  // Finding

  find({ search, kind, tag, site, skip }: NoteQuery): NotesFound {
    const where = `is_main AND (?1 IS NULL OR kind = ?1) AND (?2 IS NULL OR site = ?2)
      AND (?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?3 COLLATE NOCASE))`;
    const values = [kind, site, tag];
    const counted = (sql: string): Counted[] =>
      this.#all(sql).map(({ name, count }) => ({ name: String(name), count: Number(count) }));
    const all = {
      tags: counted(
        `SELECT value AS name, COUNT(*) AS count FROM notes, json_each(tags) WHERE is_main
         GROUP BY value COLLATE NOCASE ORDER BY count DESC, name COLLATE NOCASE`,
      ),
      sites: counted(
        `SELECT site AS name, COUNT(*) AS count FROM notes WHERE is_main AND site IS NOT NULL
         GROUP BY site ORDER BY count DESC, name`,
      ),
    };
    if (!search.trim()) {
      const total = Number(
        this.#one(`SELECT COUNT(*) AS count FROM notes WHERE ${where}`, ...values)?.count,
      );
      const rows = this.#all(
        `SELECT * FROM notes WHERE ${where} ORDER BY saved_at DESC, file LIMIT ${PAGE_SIZE} OFFSET ?4`,
        ...values,
        skip,
      );
      return { notes: rows.map((row) => this.#headOf(row)), total, ...all };
    }
    const files = this.#all(`SELECT file FROM notes WHERE ${where}`, ...values);
    const found = [...this.#search(search, new Set(files.map(({ file }) => String(file)))).keys()];
    const notes = found.slice(skip, skip + PAGE_SIZE).flatMap((file) => {
      const row = this.#one('SELECT * FROM notes WHERE file = ?', file);
      return row ? [this.#headOf(row)] : [];
    });
    return { notes, total: found.length, ...all };
  }

  /** Files and what was found in them, the best first. */
  #search(words: string, among: ReadonlySet<string>): Map<string, LiveSearchHit[]> {
    const exclude = new Set<string>();
    for (const file of this.files().keys()) {
      if (!among.has(file)) exclude.add(ownDocument(file)).add(savedDocument(file));
    }
    // It leaves documents out after it has chosen the best passages, so those have to be enough.
    const perDocument =
      exclude.size > 0 ? Math.max(3, Math.ceil(this.#index.stats().chunks / PASSAGES_PER_HIT)) : 3;
    const hits = searchWords(this.#index, words, {
      limit: HITS,
      perDocument,
      exclude,
      prefix: true,
    });
    const files = new Map<string, LiveSearchHit[]>();
    for (const hit of hits
      .map((hit) => (isOwn(hit.path) ? { ...hit, score: hit.score * OWN_COUNTS } : hit))
      .sort((a, b) => b.score - a.score)) {
      const file = fileOf(hit.path);
      files.set(file, [...(files.get(file) ?? []), hit]);
    }
    return files;
  }

  lookUp({
    words,
    kind,
    tag,
    page,
    since,
    until,
    skip,
  }: NoteLookup): Omit<FoundNotes, 'keeping' | 'waiting'> {
    const rows = this.#all(
      `SELECT * FROM notes WHERE is_main AND (?1 IS NULL OR kind = ?1) AND saved_at >= ?2
         AND saved_at < ?3
         AND (?4 IS NULL OR EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?4 COLLATE NOCASE))
       ORDER BY saved_at DESC, file`,
      ...[kind, since ?? 0, until ?? Number.MAX_SAFE_INTEGER, tag],
    ).filter(({ source }) => page === null || (source !== null && isUnder(String(source), page)));
    const fitting = new Map(rows.map((row) => [String(row.file), row]));
    const hits = words.trim() ? this.#search(words, new Set(fitting.keys())) : null;
    const files = [...(hits ?? fitting).keys()];
    const most = page === null ? TEXTS_PER_NOTE : TEXTS_PER_NAMED_NOTE;
    return {
      found: files.slice(skip, skip + FOR_AI).flatMap((file) => {
        const row = fitting.get(file);
        return row ? [this.#forAi(row, hits?.get(file) ?? null, most)] : [];
      }),
      more: files.length > skip + FOR_AI,
      notes: this.size,
    };
  }

  #forAi(row: Row, hits: readonly LiveSearchHit[] | null, most: number): FoundNote {
    const { own: _own, saved: _saved, picture, file, copies, site, ...head } = this.#headOf(row);
    const passages = hits && this.#index.passageTexts(hits.map(({ chunk }) => chunk));
    const parts = (document: string): string[] => {
      const found = hits?.filter(({ path }) => path === document) ?? [];
      const texts = found.map((hit) => around(passages?.get(hit.chunk) ?? '', hit).text);
      const some = [...new Set(texts)].filter(Boolean).slice(0, most);
      if (some.length > 0) return some;
      // Found by the other part, or not looked for. Then its beginning says what it is.
      const text = this.#index.body(document)?.trim() ?? '';
      if (!text) return [];
      return [text.length > LONGEST_TEXT ? `${text.slice(0, LONGEST_TEXT)}…` : text];
    };
    return { ...head, own: parts(ownDocument(file)), saved: parts(savedDocument(file)) };
  }
}

/** When it came into the notebook, as far as it says so. A file that somebody else made does not. */
function savedAt(note: NoteText, madeAt: number): number {
  const { createdAt, rememberedAt, likedAt, unlikedAt } = note;
  const times = [createdAt, rememberedAt, likedAt].filter((time) => time !== null);
  return times.length > 0 ? Math.min(...times) : (unlikedAt ?? Math.round(madeAt));
}

/** The last part of a path, as people wrote it into an address. */
export function nameOf(path: string): string {
  const last = path.split('/').at(-1) ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

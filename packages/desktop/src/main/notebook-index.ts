import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { QUERY_STOP_WORDS } from '@bendyline/gezel-knowledge/browser';
import {
  LiveIndex,
  type LiveSearchHit,
  type LiveSearchOptions,
  markdownChunksByTokens,
} from '@bendyline/gezel-retrieval';
import {
  type Counted,
  type CountedFolder,
  type CountedPerson,
  type FoundNote,
  type FoundNotes,
  type NoteHead,
  type NoteKind,
  type NoteLookup,
  type NoteQuery,
  type NotesFound,
  addedFolderOf,
  isOwnNote,
  isUnder,
  siteName,
} from '@bendyline/gloren';
import { extractPlainText, parseMarkdown } from '@bendyline/squisq/markdown';
import { isEnglish } from './language.ts';
import { searchWords } from './live-search.ts';
import {
  FITS_A_DRAFT,
  FITS_A_POST,
  type Fit,
  MEANING,
  type Meaning,
  NEARLY_AS_GOOD,
  NO_MEANING,
  WORTH_LISTING,
  countParts,
} from './meaning.ts';
import { type NoteText, readNote } from './note-file.ts';
import { pageNoteId, personNoteId, siteOfNote, startOfDay } from './note-names.ts';
import { around } from './page-index.ts';

export const NOTEBOOK_INDEX = 'notebook.sqlite';
/** What a row and a document are made of. When that changes, all are made again. */
const FORMAT = 4;

const TABLES = `
  CREATE TABLE facts (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE notes (
    file TEXT PRIMARY KEY, id TEXT NOT NULL,
    -- Of several files with one id, only one is shown.
    is_main INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL, title TEXT NOT NULL, source TEXT, site TEXT, author TEXT, name TEXT,
    -- The id of the note about whoever wrote it, also when there is none. That note has it, too.
    person TEXT,
    published INTEGER, saved_at INTEGER NOT NULL,
    remembered INTEGER, liked INTEGER, unliked INTEGER,
    tags TEXT NOT NULL, own TEXT NOT NULL, saved TEXT NOT NULL, picture TEXT, pictures TEXT NOT NULL,
    hash TEXT NOT NULL, mtime REAL NOT NULL, size INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX notes_by_id ON notes (id);
  CREATE INDEX notes_by_source ON notes (source);
  CREATE INDEX notes_by_person ON notes (person);
  CREATE INDEX notes_by_time ON notes (saved_at DESC);`;

const PAGE_SIZE = 50;
/** More than that, nobody looks through in a list. They find the others by their notes, or by words. */
const MOST_PEOPLE = 100;
const MOST_FOLDERS = 200;
/** More notes than an answer to a model has room for. */
const FOR_AI = 15;
const TEXTS_PER_NOTE = 2;
/** Whoever asks about one page wants more of it. */
const TEXTS_PER_NAMED_NOTE = 6;
const LONGEST_TEXT = 700;
const HITS = 200;
/** Enough where only a few are taken. */
const HITS_THAT_FIT = 50;
/** Parts to read for their meaning. To find them, the index looks at all of them each time. */
const STOCK = 500;
/** The index looks at 800 passages for each hit that one document may have. */
const PASSAGES_PER_HIT = 4 * HITS;
/** What the person wrote themselves says more about what they look for. */
const OWN_COUNTS = 1.5;
/** The same where places in two lists were added up, which are much closer to each other. */
const OWN_COUNTS_IN_BOTH = 1.1;

/** For a post, the notebook has something to say or it does not. More notes only distract. */
const NOTES_PER_POST = 2;
/** One word in common is a coincidence. */
const LEAST_SHARED = 2;
/** Two are one as well, now and then. For a draft, they have to be what the note is about. */
const LEAST_SUBJECTS = 2;
const MOST_WORDS = 40;
/** What a draft gets of the person's own words: notes, and parts of each. */
const SOURCES = 2;
const TEXTS_PER_SOURCE = 2;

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

/** A post on a page, to find what the notebook has about it. */
export interface PostToRelate {
  /** What its own note would have as its id, and the note about whoever wrote it. */
  readonly note: string;
  readonly person: string | null;
  readonly text: string;
  /** What it means, if Gloren can tell. */
  readonly meaning?: Meaning | null;
}

/** A part of a note, to find out what it means. */
export interface PartToRead {
  /** Names it for `learn`. */
  readonly hash: string;
  readonly input: string;
}

/** The same part, and what it means. */
export interface LearntPart {
  readonly hash: string;
  readonly meaning: Meaning;
}

/** A note that fits a post. */
export interface RelatedNote extends FoundNote {
  /** The id of the added folder that it is in. */
  readonly addedFolder: string | null;
}

export interface RelatedNotes {
  /** The best first. */
  readonly notes: readonly RelatedNote[];
  /** What the person wrote about whoever wrote the post. */
  readonly about: string;
  /** How many posts and pages of theirs are in the notebook. */
  readonly kept: number;
}

/** Where words for a draft may come from. */
export interface DraftSources {
  /** Added folders, by `NotebookFolder.id`. */
  readonly folders: readonly string[];
  /** The person's own notes in the notebook itself. */
  readonly notes: boolean;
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
  /** What the added folders are called, by their ids. */
  #folders: ReadonlyMap<string, string> = new Map();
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
        // As in the catalogs of Gezel: as long as its model for meanings can take in at once.
        chunking: markdownChunksByTokens(countParts, 'gloren@1'),
        embedding: { profile: MEANING, countTokens: countParts },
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

  /** Added folders by their ids, with their names. What was read from any other one is forgotten. */
  setFolders(folders: ReadonlyMap<string, string>): void {
    this.#folders = folders;
    const gone = [...this.files().keys()].filter((file) => {
      const added = addedFolderOf(file);
      return added !== null && !folders.has(added);
    });
    this.#index.transaction(() => {
      for (const file of gone) this.remove(file);
    });
    this.changes += 1;
  }

  // Following the files

  /** All files, or only those in an added folder, or with null those in the notebook itself. */
  files(within?: string | null): Map<string, FileState> {
    return new Map(
      this.#all('SELECT file, mtime, size FROM notes')
        .filter(({ file }) => within === undefined || addedFolderOf(String(file)) === within)
        .map((row) => [String(row.file), { mtime: Number(row.mtime), size: Number(row.size) }]),
    );
  }

  /** The number of notes, in an added folder or in all. */
  sizeOf(folder: string): number {
    const row = this.#one(
      "SELECT COUNT(*) AS count FROM notes WHERE is_main AND substr(file, 1, length(?1) + 1) = ?1 || '/'",
      folder,
    );
    return Number(row?.count);
  }

  get size(): number {
    const row = this.#one("SELECT COUNT(*) AS count FROM notes WHERE is_main AND kind <> 'person'");
    return Number(row?.count);
  }

  put(file: string, text: string, { mtime, size }: FileState, madeAt = mtime): void {
    const hash = versionOf(text);
    const before = this.#one('SELECT id, hash FROM notes WHERE file = ?', file);
    if (before?.hash === hash) {
      this.#run('UPDATE notes SET mtime = ?, size = ? WHERE file = ?', mtime, size, file);
      return;
    }
    const isAdded = addedFolderOf(file) !== null;
    const note = isAdded ? fromElsewhere(readNote(text)) : readNote(text);
    // Gloren may have given the file its name, and then the note was there before with another one.
    const id = isAdded ? String(before?.id ?? this.#freeId(file)) : (note.id ?? `file/${file}`);
    const title = note.title ?? (/([^/]+)\.\w+$/.exec(file)?.[1] || file);
    const site = note.source && siteName(note.source);
    const [own, saved] = note.isClipping ? ['', note.own] : [note.own, note.saved ?? ''];
    const [mine, theirs] = [picturesIn(own), picturesIn(saved)];
    const pictures = [...mine, ...theirs];
    const isNote = note.kind === 'note';
    const isOwnTitle = isOwnNote(note);
    const isPerson = note.kind === 'person';
    const person = isPerson
      ? id
      : note.author && !isNote
        ? personNoteId((note.id && siteOfNote(note.id)) || (site ?? ''), note.author)
        : null;
    this.#index.transaction(() => {
      this.#index.upsert({
        path: ownDocument(file),
        version: hash,
        title: [isOwnTitle && title, ...note.tags].filter(Boolean).join(' · '),
        body: own,
      });
      this.#index.upsert({
        path: savedDocument(file),
        version: hash,
        title: isOwnTitle
          ? ''
          : [...new Set([title, note.name, note.author, site])].filter(Boolean).join(' · '),
        // About a person, there is only their picture. Their name is what one looks for.
        body: isPerson ? `${title}\n\n@${note.author}` : saved,
      });
      this.#run(
        `INSERT OR REPLACE INTO notes (file, id, kind, title, source, site, author, name, person,
           published, saved_at, remembered, liked, unliked, tags, own, saved, picture, pictures, hash,
           mtime, size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...[file, id, note.kind, title, note.source, site, note.author, note.name, person],
        ...[
          note.publishedAt,
          isAdded ? writtenAt(note, file, Math.min(madeAt, mtime)) : savedAt(note, madeAt),
          note.rememberedAt,
          note.likedAt,
        ],
        ...[note.unlikedAt, JSON.stringify(note.tags), headOf(own), headOf(saved)],
        ...[
          (isPerson ? theirs[0] : pictures[0]) ?? null,
          JSON.stringify(pictures.map(nameOf)),
          hash,
          mtime,
          size,
        ],
      );
      for (const one of new Set([id, before?.id])) if (one) this.#chooseMain(String(one));
    });
    this.#partsChanged();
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
    this.#partsChanged();
    this.changes += 1;
  }

  /** Gloren gives a file of an added folder another name. The note stays the one that it was. */
  rename(from: string, to: string): void {
    this.#index.transaction(() => {
      this.#index.remove(ownDocument(from));
      this.#index.remove(savedDocument(from));
      this.#run("UPDATE notes SET file = ?, hash = '' WHERE file = ?", to, from);
    });
    this.#partsChanged();
  }

  /** The id of a new file in an added folder, whatever the file itself says it is. */
  #freeId(file: string): string {
    const id = `file/${file}`;
    for (let number = 1; ; number += 1) {
      const next = number === 1 ? id : `${id}#${number}`;
      if (!this.#one('SELECT 1 FROM notes WHERE id = ?', next)) return next;
    }
  }

  /** A sync service adds something to the name of a copy, so the shortest name is the first file. */
  #chooseMain(id: string): void {
    this.#run(
      `UPDATE notes SET is_main = file =
         (SELECT file FROM notes WHERE id = ?1 ORDER BY LENGTH(file), file LIMIT 1) WHERE id = ?1`,
      id,
    );
  }

  // What the notes mean. A model finds that out elsewhere, so it always comes later than the words.

  #meanings: { readonly total: number; readonly read: number } | null = null;
  /** Whether something is gone whose meaning is still here. */
  #hasLeftovers = true;
  /** What `unread` gives next. What was not learnt after all comes again later. */
  #stock: PartToRead[] = [];

  /** How many different parts the notes have, and how many of them were read for what they mean. */
  get meanings(): { readonly total: number; readonly read: number } {
    if (!this.#meanings) {
      const { total, embedded } = this.#index.embeddingStats();
      this.#meanings = { total, read: embedded };
    }
    return this.#meanings;
  }

  /**
   * Parts that nobody has read for their meaning yet, those of the latest notes first. The model does
   * not understand other languages, so those count as read. There can be more when this finds none.
   */
  unread(most: number): PartToRead[] {
    if (this.#stock.length === 0) {
      const parts = this.#index.pendingEmbeddings(STOCK);
      const others = parts.filter(({ input }) => isEnglish(input) === false);
      if (others.length > 0) this.learn(others.map(({ hash }) => ({ hash, meaning: NO_MEANING })));
      this.#stock = parts.filter((part) => !others.includes(part));
    }
    return this.#stock.splice(0, most);
  }

  learn(parts: readonly LearntPart[]): void {
    this.#index.storeEmbeddings(parts.map(({ hash, meaning }) => ({ hash, vector: meaning })));
    this.#meanings = null;
  }

  /** What a removed note meant goes as well. */
  tidy(): void {
    if (!this.#hasLeftovers) return;
    this.#index.pruneEmbeddings();
    this.#hasLeftovers = false;
    this.#meanings = null;
  }

  #partsChanged(): void {
    this.#meanings = null;
    this.#stock = [];
    this.#hasLeftovers = true;
  }

  // Single notes

  head(id: string): NoteHead | null {
    const row = this.#one('SELECT * FROM notes WHERE id = ? AND is_main', id);
    return row ? this.#headOf(row) : null;
  }

  /** The id of the note in a file. */
  idOf(file: string): string | null {
    const row = this.#one('SELECT id FROM notes WHERE file = ?', file);
    return row ? String(row.id) : null;
  }

  /** The note of a page, or else one of something that has its address, such as a post. */
  idOfPage(address: string): string | null {
    const row = this.#one(
      `SELECT id FROM notes WHERE is_main AND kind <> 'person' AND (id = ?1 OR source = ?2)
         AND substr(file, 1, 1) <> '/'
       ORDER BY id = ?1 DESC LIMIT 1`,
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

  /**
   * The files about whoever wrote this note, if they are only there for it: no other note is by them,
   * and the person wrote nothing about them.
   */
  leftWithout(id: string): string[] {
    return this.#all(
      `SELECT file FROM notes WHERE kind = 'person' AND own = '' AND tags = '[]'
         AND id = (SELECT person FROM notes WHERE id = ?1 AND is_main AND kind <> 'person')
         AND NOT EXISTS (SELECT 1 FROM notes AS other
           WHERE other.person = notes.id AND other.kind <> 'person' AND other.id <> ?1)`,
      id,
    ).map(({ file }) => String(file));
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
      person: text(row.person),
      face: row.person === null ? null : this.#faceOf(String(row.person)),
      publishedAt: time(row.published),
      savedAt: Number(row.saved_at),
      rememberedAt: time(row.remembered),
      likedAt: time(row.liked),
      unlikedAt: time(row.unliked),
      tags: JSON.parse(String(row.tags)) as string[],
      folder: this.#folders.get(addedFolderOf(String(row.file)) ?? '') ?? null,
      own: String(row.own),
      saved: String(row.saved),
      picture: text(row.picture),
      file: String(row.file),
      copies: this.filesOf(id).slice(1),
    };
  }

  #faceOf(person: string): string | null {
    const row = this.#one(
      "SELECT picture FROM notes WHERE id = ? AND is_main AND kind = 'person'",
      person,
    );
    return typeof row?.picture === 'string' ? row.picture : null;
  }

  // Finding

  find(
    { search, kind, tag, site, person, folder, skip }: NoteQuery,
    meaning: Meaning | null = null,
  ): NotesFound {
    // Nobody chose the notes about people, so they are only in a list where they were asked for.
    const withPeople = person === null && (kind === 'person' || tag !== null || !!search.trim());
    const where = `is_main AND (?1 IS NULL OR kind = ?1) AND (?2 IS NULL OR site = ?2)
      AND (?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?3 COLLATE NOCASE))
      AND (?4 IS NULL OR person = ?4)
      AND (?5 IS NULL OR substr(file, 1, length(?5) + 1) = ?5 || '/') ${withPeople ? '' : "AND kind <> 'person'"}`;
    const values = [kind, site, tag, person, folder];
    const counted = (sql: string): Counted[] =>
      this.#all(sql).map(({ name, count }) => ({ name: String(name), count: Number(count) }));
    const all = {
      kinds: counted(
        `SELECT kind AS name, COUNT(*) AS count FROM notes WHERE is_main AND kind <> 'person'
         GROUP BY kind ORDER BY count DESC, name`,
      ),
      tags: counted(
        `SELECT value AS name, COUNT(*) AS count FROM notes, json_each(tags) WHERE is_main
         GROUP BY value COLLATE NOCASE ORDER BY count DESC, name COLLATE NOCASE`,
      ),
      sites: counted(
        `SELECT site AS name, COUNT(*) AS count FROM notes
         WHERE is_main AND kind <> 'person' AND site IS NOT NULL
         GROUP BY site ORDER BY count DESC, name`,
      ),
      people: this.#people(),
      folders: this.#countedFolders(),
    };
    if (!search.trim()) {
      const total = Number(
        this.#one(`SELECT COUNT(*) AS count FROM notes WHERE ${where}`, ...values)?.count,
      );
      const rows = this.#all(
        `SELECT * FROM notes WHERE ${where} ORDER BY saved_at DESC, file LIMIT ${PAGE_SIZE} OFFSET ?6`,
        ...values,
        skip,
      );
      return { notes: rows.map((row) => this.#headOf(row)), total, ...all };
    }
    const files = this.#all(`SELECT file FROM notes WHERE ${where}`, ...values);
    const among = new Set(files.map(({ file }) => String(file)));
    const found = [...this.#search(search, meaning, among).keys()];
    const notes = found.slice(skip, skip + PAGE_SIZE).flatMap((file) => {
      const row = this.#one('SELECT * FROM notes WHERE file = ?', file);
      return row ? [this.#headOf(row)] : [];
    });
    return { notes, total: found.length, ...all };
  }

  #people(): CountedPerson[] {
    // From the notes of each, SQLite takes the other values out of the latest one.
    return this.#all(
      `SELECT by.person, by.author, by.site, COALESCE(about.title, by.name, by.author) AS name,
         COUNT(*) AS count, MAX(by.saved_at) AS latest
       FROM notes AS by LEFT JOIN notes AS about
         ON about.id = by.person AND about.is_main AND about.kind = 'person'
       WHERE by.is_main AND by.kind <> 'person' AND by.person IS NOT NULL
       GROUP BY by.person ORDER BY count DESC, latest DESC LIMIT ${MOST_PEOPLE}`,
    ).map((row) => ({
      id: String(row.person),
      name: String(row.name),
      author: String(row.author),
      site: typeof row.site === 'string' ? row.site : null,
      count: Number(row.count),
    }));
  }

  /** The added folders and those in them, in the order of a tree. */
  #countedFolders(): CountedFolder[] {
    const counts = new Map([...this.#folders.keys()].map((id) => [id, 0]));
    for (const row of this.#all(
      "SELECT file FROM notes WHERE is_main AND substr(file, 1, 1) = '/'",
    )) {
      const parts = String(row.file).split('/');
      for (let end = 2; end < parts.length; end += 1) {
        const id = parts.slice(0, end).join('/');
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return [...counts]
      .map(([id, count]) => {
        const [, added = '', ...below] = id.split('/');
        return { id, count, way: [this.#folders.get(`/${added}`) ?? added, ...below] };
      })
      .sort((a, b) => compareWays(a.way, b.way))
      .slice(0, MOST_FOLDERS)
      .map(({ id, count, way }) => ({
        ...{ id, name: way.at(-1) ?? '', depth: way.length - 1, count },
      }));
  }

  /** Files and what was found in them, the best first. */
  #search(
    words: string,
    meaning: Meaning | null,
    among: ReadonlySet<string>,
  ): Map<string, LiveSearchHit[]> {
    const exclude = this.#allBut((path) => among.has(fileOf(path)));
    // It leaves documents out after it has chosen the best passages, so those have to be enough.
    const perDocument =
      exclude.size > 0 ? Math.max(3, Math.ceil(this.#index.stats().chunks / PASSAGES_PER_HIT)) : 3;
    const options = { limit: HITS, perDocument, exclude, prefix: true };
    const hits = meaning
      ? this.#searchBoth(words, meaning, options)
      : searchWords(this.#index, words, options);
    const ownCounts = meaning ? OWN_COUNTS_IN_BOTH : OWN_COUNTS;
    const files = new Map<string, LiveSearchHit[]>();
    for (const hit of hits
      .map((hit) => (isOwn(hit.path) ? { ...hit, score: hit.score * ownCounts } : hit))
      .sort((a, b) => b.score - a.score)) {
      const file = fileOf(hit.path);
      files.set(file, [...(files.get(file) ?? []), hit]);
    }
    return files;
  }

  /** The documents that do not count. */
  #allBut(counts: (path: string) => boolean): Set<string> {
    return new Set(
      [...this.files().keys()]
        .flatMap((file) => [ownDocument(file), savedDocument(file)])
        .filter((path) => !counts(path)),
    );
  }

  /** What has the words, and what says the same in others, as one list. */
  #searchBoth(words: string, meaning: Meaning, options: LiveSearchOptions): LiveSearchHit[] {
    const isPerson = this.#db.prepare("SELECT 1 FROM notes WHERE file = ? AND kind = 'person'");
    const hits = this.#index.hybridSearch(words, meaning, options).filter(
      ({ path, arms }) =>
        // Of names, a model finds that they are alike because they are names.
        arms?.lexical !== undefined || isOwn(path) || !isPerson.get(fileOf(path)),
    );
    const best = Math.max(...hits.map(({ similarity = 0 }) => similarity));
    const fitting = hits.filter(
      ({ arms, similarity = 0 }) =>
        arms?.lexical !== undefined || similarity >= best - WORTH_LISTING,
    );
    if (fitting.some(({ arms }) => arms?.lexical !== undefined)) return fitting;
    // The words may only be too common in a small notebook.
    const known = new Set(fitting.map(({ chunk }) => chunk));
    const others = searchWords(this.#index, words, options).filter(
      ({ chunk }) => !known.has(chunk),
    );
    return [...fitting, ...others.map((hit) => ({ ...hit, score: 0 }))];
  }

  lookUp(
    { words, kind, tag, author, page, since, until, skip }: NoteLookup,
    meaning: Meaning | null = null,
  ): Omit<FoundNotes, 'keeping' | 'waiting'> {
    // About other people, only what the person wrote is worth reading.
    const rows = this.#all(
      `SELECT * FROM notes WHERE is_main AND (?1 IS NULL OR kind = ?1) AND saved_at >= ?2
         AND saved_at < ?3
         AND (?4 IS NULL OR EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?4 COLLATE NOCASE))
         AND (?5 IS NULL OR ?5 COLLATE NOCASE IN (author, name))
         AND (kind <> 'person' OR ?1 = 'person' OR own <> '' OR tags <> '[]')
       ORDER BY saved_at DESC, file`,
      ...[kind, since ?? 0, until ?? Number.MAX_SAFE_INTEGER, tag, author],
    ).filter(({ source }) => page === null || (source !== null && isUnder(String(source), page)));
    const fitting = new Map(rows.map((row) => [String(row.file), row]));
    const hits = words.trim() ? this.#search(words, meaning, new Set(fitting.keys())) : null;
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

  /**
   * What the notebook has about these posts: first the notes that mean something similar, then those
   * that share words with them.
   */
  related(posts: readonly PostToRelate[]): RelatedNotes[] {
    const sharing = this.#sharing();
    const files = this.#filesWith("kind <> 'person'");
    return posts.map(({ note, person, text, meaning = null }) => {
      // The post itself may be in the notebook. Nothing is as similar to it as that.
      const itself = this.filesOf(note);
      const counts = (file: string) => files.has(file) && !itself.includes(file);
      const notes = this.#fitting(meaning, FITS_A_POST, counts, () => sharing(text))
        .flatMap(({ file, hits }) => {
          const row = this.#one(
            "SELECT * FROM notes WHERE file = ? AND is_main AND kind <> 'person' AND id <> ?",
            file,
            note,
          );
          return row ? [{ row, hits }] : [];
        })
        .slice(0, NOTES_PER_POST)
        .map(({ row, hits }) => ({
          ...this.#forAi(row, hits, 1),
          addedFolder: addedFolderOf(String(row.file)),
        }));
      return { notes, ...this.#aboutPerson(person) };
    });
  }

  /**
   * What the person wrote on the subject of a text, for a draft of theirs. Only their own words, and
   * only from where they allowed it, for others will read what a model takes from them.
   */
  sources(
    text: string,
    { folders, notes }: DraftSources,
    meaning: Meaning | null = null,
  ): FoundNote[] {
    const mayUse = (file: string): boolean => {
      const added = addedFolderOf(file);
      return added === null ? notes : folders.includes(added);
    };
    const files = this.#filesWith("kind = 'note'");
    const mine = (file: string) => files.has(file) && mayUse(file);
    const counts = (path: string) => isOwn(path) && mine(fileOf(path));
    const sharing = () => this.#sharing(counts)(text);
    const exclude = this.#allBut(counts);
    return this.#fitting(meaning, FITS_A_DRAFT, mine, sharing, LEAST_SUBJECTS, exclude)
      .flatMap(({ file, hits }) => {
        const row = this.#one(
          "SELECT * FROM notes WHERE file = ? AND is_main AND kind = 'note'",
          file,
        );
        const found = row && this.#forAi(row, hits, TEXTS_PER_SOURCE);
        return found && found.own.length > 0 ? [{ ...found, saved: [] }] : [];
      })
      .slice(0, SOURCES);
  }

  /** The files of the notes that are like this. */
  #filesWith(condition: string): Set<string> {
    const rows = this.#all(`SELECT file FROM notes WHERE is_main AND ${condition}`);
    return new Set(rows.map(({ file }) => String(file)));
  }

  /**
   * The files that fit a text, the best first. Without its meaning, or while there are still notes to
   * read for theirs, those that share words with it have to do.
   */
  #fitting(
    meaning: Meaning | null,
    { alone, withWords }: Fit,
    counts: (file: string) => boolean,
    sharing: () => readonly SharingFile[],
    /** Where only the words speak for a file: how many of them it has to be about. */
    leastSubjects = 0,
    exclude: ReadonlySet<string> = new Set(),
  ): FoundFile[] {
    if (!meaning) {
      return sharing().filter(({ file, subjects }) => counts(file) && subjects >= leastSubjects);
    }
    const similar = new Map<string, LiveSearchHit[]>();
    // It leaves documents out after it has chosen the best passages, so those have to be enough.
    const limit = exclude.size > 0 ? HITS : HITS_THAT_FIT;
    const options = { limit, perDocument: 2, floor: Math.min(alone, withWords), exclude };
    const hits = this.#index
      .semanticSearch(meaning, options)
      .filter(({ path }) => counts(fileOf(path)));
    for (const hit of hits) {
      const file = fileOf(hit.path);
      similar.set(file, [...(similar.get(file) ?? []), hit]);
    }
    const least = Math.max(alone, (hits[0]?.similarity ?? 0) - NEARLY_AS_GOOD);
    const best: FoundFile[] = [...similar]
      .filter(([, [hit]]) => (hit?.similarity ?? 0) >= least)
      .map(([file, hits]) => ({ file, hits }));
    const { read, total } = this.meanings;
    const isWhole = read >= total;
    // Mostly there is nothing between the two, and then nobody has to look for the words.
    if (isWhole && similar.size === best.length) return best;
    const known = new Set(best.map(({ file }) => file));
    const others = sharing().filter(
      ({ file, subjects }) =>
        counts(file) &&
        !known.has(file) &&
        (similar.has(file) || (!isWhole && subjects >= leastSubjects)),
    );
    return [...best, ...others];
  }

  /**
   * Finds the files that share enough words with a text, the best first, and where these are. Scores
   * only compare within one search, so what counts is how many of the words are in a file that are in
   * few others. It remembers what it found for a word, so it is only for one question.
   */
  #sharing(counts: (path: string) => boolean = () => true) {
    const found = new Map<string, readonly LiveSearchHit[]>();
    const all = this.size;
    const hitsFor = (word: string): readonly LiveSearchHit[] => {
      const known = found.get(word);
      if (known) return known;
      const hits = this.#index.search(word, { limit: HITS, perDocument: 1 });
      const files = new Set(hits.map(({ path }) => fileOf(path)));
      const isTelling = files.size <= Math.max(3, all / 10);
      // A word that is in many notes says little. But in a blog about lamps, "lamps" is one of them,
      // and it tells something about each note that the person called so.
      const telling = hits.filter(
        (hit) => counts(hit.path) && (isTelling || (isOwn(hit.path) && isSubject(word, hit))),
      );
      found.set(word, telling);
      return telling;
    };
    return (text: string): SharingFile[] => {
      const shared = new Map<
        string,
        { words: Set<string>; subjects: Set<string>; score: number; hits: LiveSearchHit[] }
      >();
      for (const word of tellingWords(text)) {
        const hits = hitsFor(word);
        const rarity = Math.log(1 + all / Math.max(1, hits.length));
        for (const hit of hits) {
          const file = fileOf(hit.path);
          const one = shared.get(file) ?? {
            ...{ words: new Set(), subjects: new Set(), score: 0, hits: [] },
          };
          if (!one.words.has(word)) one.score += rarity * (isOwn(hit.path) ? OWN_COUNTS : 1);
          one.words.add(word);
          if (isSubject(word, hit)) one.subjects.add(word);
          one.hits.push(hit);
          shared.set(file, one);
        }
      }
      return [...shared]
        .filter(([, { words }]) => words.size >= LEAST_SHARED)
        .sort(([, a], [, b]) => b.score - a.score)
        .map(([file, { hits, subjects }]) => ({ file, hits, subjects: subjects.size }));
    };
  }

  #aboutPerson(person: string | null): Pick<RelatedNotes, 'about' | 'kept'> {
    if (!person) return { about: '', kept: 0 };
    const about = this.#one(
      "SELECT own FROM notes WHERE id = ? AND is_main AND kind = 'person'",
      person,
    );
    const kept = this.#one(
      "SELECT COUNT(*) AS count FROM notes WHERE person = ? AND is_main AND kind <> 'person'",
      person,
    );
    return { about: String(about?.own ?? ''), kept: Number(kept?.count ?? 0) };
  }

  /** What the person files their notes under, the most used first. */
  tags(most: number): string[] {
    return this.#all(
      `SELECT value AS name, COUNT(*) AS count FROM notes, json_each(tags) WHERE is_main
       GROUP BY value COLLATE NOCASE ORDER BY count DESC, name COLLATE NOCASE LIMIT ?`,
      most,
    ).map(({ name }) => String(name));
  }

  #forAi(row: Row, hits: readonly LiveSearchHit[] | null, most: number): FoundNote {
    const all = this.#headOf(row);
    const { own: _own, saved: _saved, picture, file, copies, site, person, face, ...head } = all;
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
    return {
      ...head,
      own: parts(ownDocument(file)),
      saved: head.kind === 'person' ? [] : parts(savedDocument(file)),
    };
  }
}

/** Where something was found in a file, the best first. */
interface FoundFile {
  readonly file: string;
  readonly hits: readonly LiveSearchHit[];
}
interface SharingFile extends FoundFile {
  /** How many of the words are in its title, its tags or a heading. */
  readonly subjects: number;
}

/** Whether the title, a tag or a heading has this word. */
const isSubject = (word: string, { title, headingPath }: LiveSearchHit): boolean =>
  [title, ...headingPath]
    .join(' ')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .includes(word);

/** Each folder right before those in it. */
function compareWays(a: readonly string[], b: readonly string[]): number {
  const at = a.findIndex((name, index) => name !== b[index]);
  if (at === -1) return a.length - b.length;
  const other = b[at];
  return other === undefined ? 1 : (a[at] ?? '').localeCompare(other, undefined, { numeric: true });
}

/**
 * A file of an added folder as a note. It is not Gloren's, so what it says about itself in Gloren's
 * words means nothing here: another notebook would bring its bookmarks, and take the place of notes.
 */
const fromElsewhere = (note: NoteText): NoteText => ({
  ...note,
  ...{ id: null, kind: 'note', author: null, name: null, to: null },
  ...{ rememberedAt: null, likedAt: null, unlikedAt: null },
});

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** The words of a post that can say what it is about, each once. */
export function tellingWords(text: string): string[] {
  const plain = text.replace(/https?:\/\/\S+|@\w+/g, ' ').toLowerCase();
  const words = [...segmenter.segment(plain)].flatMap(({ segment, isWordLike }) => {
    // Scripts without spaces have short words.
    const least = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d'’]+$/u.test(segment)
      ? 4
      : 2;
    const tells = isWordLike && segment.length >= least && !/^\d+$/.test(segment);
    return tells && !QUERY_STOP_WORDS.has(segment) ? [segment] : [];
  });
  return [...new Set(words)].slice(0, MOST_WORDS);
}

/** When it came into the notebook, as far as it says so. A file that somebody else made does not. */
function savedAt(note: NoteText, madeAt: number): number {
  const { createdAt, rememberedAt, likedAt, unlikedAt } = note;
  const times = [createdAt, rememberedAt, likedAt].filter((time) => time !== null);
  return times.length > 0 ? Math.min(...times) : (unlikedAt ?? Math.round(madeAt));
}

/** When a file from elsewhere was written, as far as it says so. A blog often has the day in its name. */
function writtenAt({ publishedAt, createdAt }: NoteText, file: string, madeAt: number): number {
  const day = startOfDay(/\b(\d{4}-\d{2}-\d{2})(?!\d)/.exec(nameOf(file))?.[1] ?? '');
  return publishedAt ?? createdAt ?? (Number.isNaN(day) ? Math.round(madeAt) : day);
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

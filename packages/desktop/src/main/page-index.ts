import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { QUERY_STOP_WORDS } from '@bendyline/gezel-knowledge/browser';
import {
  LiveIndex,
  type LiveSearchHit,
  markdownChunksByCharacters,
} from '@bendyline/gezel-retrieval';
import {
  type FoundPage,
  type FoundText,
  type PageLookup,
  type PageVersion,
  type PagesFound,
  isUnder,
} from '@bendyline/gloren';
import { LastSaid } from './page-changes.ts';
import { textIn } from './page-files.ts';

export const INDEX_FILE = 'search.sqlite';
/** What a document is made of. When that changes, all are made again. */
const FORMAT = 'gloren-pages@1';

/** More pages than an answer to a model has room for. */
const PAGES = 20;
const TEXTS_PER_PAGE = 2;
/** Whoever asks about one page wants more of it. */
const TEXTS_PER_NAMED_PAGE = 6;
const LONGEST_TEXT = 700;
/** As many as the index gives at once, and how often it is asked for the next ones. */
const HITS = 200;
const ROUNDS = 10;
/** The index looks at 800 passages for each hit that one document may have, and at most at 160,000. */
const PASSAGES_PER_HIT = 4 * HITS;

/** Pages of the database that one step merges. It takes a few hundredths of a second. */
const MERGED_AT_ONCE = 200;

type Row = Record<string, unknown>;

interface Version {
  readonly id: number;
  readonly page: number;
  readonly source: PageVersion['source'];
  readonly title: string;
  readonly at: number;
  readonly seenAt: number;
  /** Below the folder of the archive. */
  readonly folder: string;
}

interface Found {
  readonly version: Version;
  readonly headings: readonly string[];
  readonly text: string;
  readonly line: string;
}

/** The time is a part of it, because the database gives the number of a deleted version again. */
const nameOf = ({ page, id, at }: Pick<Version, 'page' | 'id' | 'at'>): string =>
  `${page}/${id}-${at}`;
const pageOf = (name: string): number => Number(name.split('/', 1)[0]);
const idOf = (name: string): number => Number(/\/(\d+)-/.exec(name)?.[1]);

/** Which versions a page had when it was read. */
const stateOf = (names: readonly string[]): string =>
  createHash('sha256').update(names.join('\n')).digest('base64url').slice(0, 22);

/**
 * The words on all pages that the archive keeps, to find a page by what it said. It is made from
 * the files of the archive alone, and can be deleted at any time.
 *
 * Every version of a page is a document, with the lines that no later one has. So the text of a
 * page is there once, however many versions there are, and what is gone from it is still found.
 *
 * All of this blocks, so it belongs into a thread of its own: see `search-thread.ts`.
 */
export class PageIndex {
  readonly #folder: string;
  /** The list of the archive, only to read. */
  readonly #versions: DatabaseSync;
  readonly #db: DatabaseSync;
  readonly #index: LiveIndex;
  /** The documents of each page, and what they were made from. Only that of the last version says so. */
  readonly #documents = new Map<number, Map<string, string>>();
  /** Pages that still have to be read. Those seen last come first. */
  readonly #waiting = new Set<number>();
  /** How the next step of merging begins, while something has to be erased. */
  #erasing: 'begins' | 'goes on' | null = null;

  constructor(folder: string) {
    this.#folder = folder;
    this.#versions = new DatabaseSync(join(folder, 'versions.sqlite'), {
      readOnly: true,
      timeout: 2_000,
    });
    this.#db = new DatabaseSync(join(folder, INDEX_FILE), { timeout: 2_000 });
    try {
      this.#db.exec(
        'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;',
      );
      this.#index = LiveIndex.open(this.#db, {
        chunking: markdownChunksByCharacters(),
        appVersion: FORMAT,
      });
      for (const { path, version } of this.#index.manifest()) {
        const documents = this.#documents.get(pageOf(path)) ?? new Map<string, string>();
        this.#documents.set(pageOf(path), documents.set(path, version));
      }
      if (this.#number('user_version') === 1) this.#erasing = 'begins';
      this.#findWork();
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    this.#versions.close();
    this.#db.close();
  }

  /** How much of the disk it needs. */
  get bytes(): number {
    const pages = this.#number('page_count') - this.#number('freelist_count');
    return pages * this.#number('page_size');
  }

  #number(pragma: string): number {
    return Number(Object.values(this.#db.prepare(`PRAGMA ${pragma}`).get() ?? {})[0]);
  }

  // Following the archive

  /** Pages that changed while nobody followed, or that were never read. */
  #findWork(): void {
    const pages = new Map<number, { names: string[]; seenAt: number }>();
    const versions = this.#versions.prepare(
      'SELECT id, page, at, seen_at FROM versions ORDER BY page, at DESC, id DESC',
    );
    for (const row of versions.all() as Row[]) {
      const page = Number(row.page);
      const known = pages.get(page) ?? { names: [], seenAt: 0 };
      known.names.push(nameOf({ page, id: Number(row.id), at: Number(row.at) }));
      known.seenAt = Math.max(known.seenAt, Number(row.seen_at));
      pages.set(page, known);
    }
    const isRead = (page: number, names: readonly string[]) =>
      this.#documents.get(page)?.get(names[0] ?? '') === stateOf(names);
    // What is not kept any more goes first, and may be something that the person deleted.
    for (const [page, documents] of this.#documents) {
      const names = new Set(pages.get(page)?.names);
      if (![...documents.keys()].every((name) => names.has(name))) this.#waiting.add(page);
    }
    if (this.#waiting.size > 0) this.#erase();
    for (const [page] of [...pages]
      .filter(([page, { names }]) => !isRead(page, names))
      .sort(([, a], [, b]) => b.seenAt - a.seenAt)) {
      this.#waiting.add(page);
    }
  }

  /** Do one piece of what there is to do. Returns whether that was all. */
  work(): boolean {
    const [page] = this.#waiting;
    if (page !== undefined) this.#read(page);
    else if (this.#erasing) this.#merge();
    return this.#waiting.size === 0 && !this.#erasing;
  }

  /** The versions of these pages are not what they were. `erase` leaves nothing of what is gone. */
  follow(pages: readonly number[], erase = false): void {
    for (const page of pages) this.#read(page);
    if (erase) this.#erase();
  }

  #erase(): void {
    this.#erasing = 'begins';
    // Gloren may be closed before the end.
    this.#db.exec('PRAGMA user_version = 1');
  }

  #read(page: number): void {
    const versions = this.#versionsOf(page);
    const names = versions.map(nameOf);
    const said = new Map<Version['source'], { lines: LastSaid; titles: Set<string> }>();
    const documents = versions.flatMap((version, index) => {
      const known = said.get(version.source);
      const { lines, titles } = known ?? { lines: new LastSaid(), titles: new Set<string>() };
      if (!known) said.set(version.source, { lines, titles });
      const text = this.#textOf(version);
      const taken = lines.take(text);
      // Its name counts for much, so it must not bring up every version there ever was.
      const title = titles.has(version.title) ? '' : version.title;
      titles.add(version.title);
      const body = known ? taken : text;
      const isWanted = index === 0 || body || title;
      const state = index === 0 ? stateOf(names) : '';
      return isWanted ? [{ path: names[index] ?? '', version: state, title, body }] : [];
    });

    const before = this.#documents.get(page) ?? new Map<string, string>();
    const wanted = new Map(documents.map(({ path, version }) => [path, version]));
    this.#index.transaction(() => {
      for (const path of before.keys()) if (!wanted.has(path)) this.#index.remove(path);
      for (const document of documents) {
        const { path, version, title, body } = document;
        const isThere =
          before.get(path) === version &&
          this.#index.get(path)?.title === title &&
          this.#index.body(path) === body;
        if (!isThere) this.#index.upsert(document);
      }
    });
    if (wanted.size > 0) this.#documents.set(page, wanted);
    else this.#documents.delete(page);
    this.#waiting.delete(page);
    if (this.#erasing) this.#erasing = 'begins';
  }

  /**
   * The words of a removed document stay in the file until the parts they are in are merged, and
   * it would tell their order, too. The package has no way to ask for that, so this knows its table.
   */
  #merge(): void {
    const changes = () =>
      Number((this.#db.prepare('SELECT total_changes() AS count').get() as Row).count);
    const before = changes();
    // Below zero, it begins with all parts. FTS5 says that way when nothing is left to do.
    const count = this.#erasing === 'begins' ? -MERGED_AT_ONCE : MERGED_AT_ONCE;
    this.#db.exec(`INSERT INTO fts_chunks (fts_chunks, rank) VALUES ('merge', ${count})`);
    this.#erasing = 'goes on';
    if (changes() - before >= 2) return;
    this.#erasing = null;
    this.#db.exec('PRAGMA user_version = 0; PRAGMA wal_checkpoint(TRUNCATE);');
  }

  clear(): void {
    this.#index.clear();
    this.#documents.clear();
    this.#waiting.clear();
    this.#erasing = null;
    this.#db.exec('PRAGMA user_version = 0; VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
  }

  // The archive

  #versionsWhere(where: string, ...values: (string | number)[]): Version[] {
    const rows = this.#versions
      .prepare(
        `SELECT v.*, p.folder AS page_folder FROM versions v JOIN pages p ON p.id = v.page
         WHERE ${where} ORDER BY v.at DESC, v.id DESC`,
      )
      .all(...values) as Row[];
    return rows.map((row) => ({
      id: Number(row.id),
      page: Number(row.page),
      source: row.source as Version['source'],
      title: String(row.title),
      at: Number(row.at),
      seenAt: Number(row.seen_at),
      folder: `${row.page_folder}/${row.folder}`,
    }));
  }

  /** The latest first. */
  #versionsOf(page: number): Version[] {
    return this.#versionsWhere('v.page = ?', page);
  }

  #textOf({ folder }: Version): string {
    try {
      return textIn(readFileSync(join(this.#folder, 'sites', folder, 'page.md'), 'utf8'));
    } catch {
      // It was deleted just now, or is lost.
      return '';
    }
  }

  // Finding

  find(query: PageLookup): Omit<PagesFound, 'keeping'> {
    const { pages, others } = this.#among(query);
    const found = new Map<number, Found[]>();
    const wanted = query.skip + PAGES + 1;
    for (let round = 0; round < ROUNDS && found.size < wanted; round += 1) {
      const hits = this.#search(query.words, others);
      const passages = this.#index.passageTexts(hits.map(({ chunk }) => chunk));
      for (const hit of hits) this.#add(found, hit, passages.get(hit.chunk) ?? '', query);
      // A page with many versions would leave no room for others.
      for (const { path } of hits) {
        for (const name of this.#documents.get(pageOf(path))?.keys() ?? []) others.add(name);
      }
      if (hits.length < HITS) break;
    }
    return {
      found: [...found]
        .slice(query.skip, query.skip + PAGES)
        .map(([page, texts]) => this.#describe(page, texts)),
      more: found.size > query.skip + PAGES,
      pages,
      waiting: this.#waiting.size,
    };
  }

  /** On how many pages to look, and which documents to leave out. */
  #among({ page, since, until }: PageLookup): { pages: number; others: Set<string> } {
    if (page === null && since === null && until === null) {
      return { pages: this.#documents.size, others: new Set() };
    }
    // What is there now may have been there long before.
    const rows = this.#versions
      .prepare(
        `SELECT v.id, v.page, v.at, p.address FROM versions v JOIN pages p ON p.id = v.page
         WHERE v.seen_at >= ? AND (SELECT MIN(b.at) FROM versions b
           WHERE b.page = v.page AND b.source = v.source) < ?`,
      )
      .all(since ?? 0, until ?? Number.MAX_SAFE_INTEGER) as Row[];
    const pages = new Map<number, boolean>();
    const names = new Set<string>();
    for (const row of rows) {
      const id = Number(row.page);
      const fits = pages.get(id) ?? (page === null || isUnder(String(row.address), page));
      pages.set(id, fits);
      if (fits) names.add(nameOf({ page: id, id: Number(row.id), at: Number(row.at) }));
    }
    const others = new Set<string>();
    for (const documents of this.#documents.values()) {
      for (const name of documents.keys()) if (!names.has(name)) others.add(name);
    }
    return { pages: [...pages.values()].filter(Boolean).length, others };
  }

  #search(words: string, exclude: ReadonlySet<string>): LiveSearchHit[] {
    // It leaves documents out after it has chosen the best passages, so those have to be enough.
    const perDocument =
      exclude.size > 0 ? Math.max(3, Math.ceil(this.#index.stats().chunks / PASSAGES_PER_HIT)) : 3;
    const options = { limit: HITS, perDocument, exclude };
    const hits = this.#index.search(words, options);
    if (hits.length > 0) return hits;
    // It also leaves out words that are in most passages, even when the others are nowhere.
    // That is right for thousands of pages, but not for the first few.
    const best = new Map<number, LiveSearchHit>();
    for (const word of new Set(
      words
        .toLowerCase()
        .match(/[\p{L}\p{N}_]+/gu)
        ?.slice(0, 16),
    )) {
      if (QUERY_STOP_WORDS.has(word)) continue;
      for (const hit of this.#index.search(word, options)) {
        if (hit.score > (best.get(hit.chunk)?.score ?? 0)) best.set(hit.chunk, hit);
      }
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, HITS);
  }

  #add(found: Map<number, Found[]>, hit: LiveSearchHit, passage: string, query: PageLookup): void {
    const [version] = this.#versionsWhere('v.id = ?', idOf(hit.path));
    // What the archive does not have any more is not there, whatever the index says.
    if (!version || nameOf(version) !== hit.path) return;
    const texts = found.get(version.page) ?? [];
    const one = { version, headings: hit.headingPath, ...around(passage, hit) };
    // A visit and a check often see the same. What the person saw counts more.
    const same = texts.findIndex(({ line }) => line === one.line);
    if (same !== -1) {
      if (version.source === 'visit' && texts[same]?.version.source !== 'visit') texts[same] = one;
      return;
    }
    if (texts.length >= (query.page === null ? TEXTS_PER_PAGE : TEXTS_PER_NAMED_PAGE)) return;
    const { until } = query;
    if (until !== null && version.at >= until && this.#firstSeen(one) >= until) return;
    texts.push(one);
    found.set(version.page, texts);
  }

  /** When a line came. It stayed until this version, so each look leaves half of the others. */
  #firstSeen({ version: { page, source, at }, line }: Found): number {
    const versions = this.#versionsWhere(
      'v.page = ? AND v.source = ? AND v.at <= ?',
      page,
      source,
      at,
    );
    let has = 0;
    let after = versions.length;
    while (after - has > 1) {
      const middle = Math.floor((has + after) / 2);
      const version = versions[middle];
      if (version && this.#textOf(version).includes(line)) has = middle;
      else after = middle;
    }
    return versions[has]?.at ?? at;
  }

  #describe(page: number, texts: readonly Found[]): FoundPage {
    const row = this.#versions
      .prepare('SELECT address, title FROM pages WHERE id = ?')
      .get(page) as Row;
    const gone = this.#versions.prepare(
      'SELECT MIN(at) AS at FROM versions WHERE page = ? AND source = ? AND at > ?',
    );
    return {
      address: String(row.address),
      title: String(row.title),
      texts: texts.map((one): FoundText => {
        const { version, headings, text } = one;
        const next = (gone.get(page, version.source, version.at) as Row).at;
        return {
          headings,
          text,
          from: this.#firstSeen(one),
          seenAt: version.seenAt,
          goneAt: next === null ? null : Number(next),
          source: version.source,
        };
      }),
    };
  }
}

/** The lines of a passage around what was found, and the line that it was found in. */
export function around(
  passage: string,
  { snippet, ranges }: Pick<LiveSearchHit, 'snippet' | 'ranges'>,
): { readonly text: string; readonly line: string } {
  const [match] = ranges;
  const start = Math.max(0, passage.indexOf(snippet.replace(/^…|…$/g, '')));
  // Found by its title or a heading, it begins at the beginning.
  const at = match ? start + match[0] - (snippet.startsWith('…') ? 1 : 0) : 0;
  const lines = passage.split('\n');
  let from = passage.slice(0, at).split('\n').length - 1;
  let to = from + 1;
  const line = lines[from] ?? '';
  let room = LONGEST_TEXT - line.length;
  if (room < 0) {
    const inLine = at - (passage.lastIndexOf('\n', at - 1) + 1);
    const first = Math.max(0, Math.min(inLine - LONGEST_TEXT / 4, line.length - LONGEST_TEXT));
    const last = first + LONGEST_TEXT;
    const part = line.slice(first, last);
    const text = `${first > 0 ? '…' : ''}${part}${last < line.length ? '…' : ''}`;
    return { text, line };
  }
  for (let goesOn = true; goesOn; ) {
    goesOn = false;
    // What follows says more than what came before.
    for (const isAfter of [true, true, false]) {
      const next = lines[isAfter ? to : from - 1];
      if (next === undefined || next.length >= room) continue;
      room -= next.length + 1;
      if (isAfter) to += 1;
      else from -= 1;
      goesOn = true;
    }
  }
  return { text: lines.slice(from, to).join('\n').trim(), line: match ? line : '' };
}

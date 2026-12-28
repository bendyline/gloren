import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { zstdCompress, zstdDecompress } from 'node:zlib';
import {
  type Account,
  type ChangeItem,
  type ChangesFound,
  type ChangesLookup,
  type CheckEvery,
  type CheckProblem,
  type EntriesFound,
  type EntryLookup,
  type EntryQuery,
  type KeptEntry,
  type PageChange,
  type PageVersion,
  type PageWatch,
  type VersionChanges,
  type VersionsSize,
  isUnder,
} from '@bendyline/gloren';
import { entriesFile, entriesIn, entryChanges } from './entry-changes.ts';
import type { FoundEntries } from './entry-rules.ts';
import { ANSWER_TABLES, ENTRY_TABLES, EntryTable } from './entry-table.ts';
import { type SavedFile, hashOf } from './mhtml.ts';
import {
  type Changes,
  changesBetween,
  countsOf,
  isSame,
  parseChanges,
  plainLine,
} from './page-changes.ts';
import {
  ABOUT_THIS_FOLDER,
  changesFile,
  folderOf,
  pageFile,
  stampOf,
  textIn,
} from './page-files.ts';

const compress = promisify(zstdCompress);
const decompress = promisify(zstdDecompress);

/** Each entry brings the database one version further. Never change one that shipped; add another. */
const MIGRATIONS = [
  `CREATE TABLE pages (
     id INTEGER PRIMARY KEY, address TEXT NOT NULL UNIQUE, folder TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL
   ) STRICT;
   CREATE TABLE versions (
     id INTEGER PRIMARY KEY, page INTEGER NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
     source TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL, folder TEXT NOT NULL,
     at INTEGER NOT NULL, seen_at INTEGER NOT NULL, bytes INTEGER NOT NULL, changes TEXT
   ) STRICT;
   CREATE INDEX versions_by_page ON versions (page, at DESC);
   CREATE INDEX versions_by_age ON versions (seen_at);
   CREATE TABLE files (
     hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL, packed INTEGER NOT NULL
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE version_files (
     version INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
     url TEXT NOT NULL, type TEXT NOT NULL, hash TEXT NOT NULL REFERENCES files (hash),
     PRIMARY KEY (version, url)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX version_files_by_hash ON version_files (hash);
   CREATE TABLE watches (
     page INTEGER PRIMARY KEY REFERENCES pages (id) ON DELETE CASCADE,
     every INTEGER NOT NULL, notify INTEGER NOT NULL,
     checked_at INTEGER, changed_at INTEGER, problem TEXT, failures INTEGER NOT NULL DEFAULT 0
   ) STRICT;`,
  ENTRY_TABLES,
  ANSWER_TABLES,
  // When the person last saw what a check had found. What changed before this was there, they know.
  `ALTER TABLE watches ADD COLUMN seen_at INTEGER;
   UPDATE watches SET seen_at = changed_at;`,
];

const UNFINISHED = '.new-';
const ENTRIES_FILE = 'entries.json';
/** Many versions of a page can have been there while an entry only passed by. */
const VERSIONS_TRIED = 8;
/** More changes than an answer to a model has room for. */
const FOR_AI = 40;
/** These are compressed already. */
const PACKED_TYPES = /^(?:image\/(?!svg|bmp)|video\/|audio\/|font\/woff|application\/font-woff)/;

type Value = string | number | null;
type Row = Record<string, unknown>;

/** What was read from a page. */
export interface Look {
  /** From `pageAddress`: what the versions are kept under. */
  readonly address: string;
  /** The address it really had. */
  readonly url: string;
  readonly title: string;
  readonly source: PageVersion['source'];
  readonly at: number;
  /** Markdown. */
  readonly text: string;
  /** What the page says about itself, for `data.json`. */
  readonly data: Readonly<Record<string, unknown>>;
  /** What a rule found on it. Null without a rule, and when it found nothing. */
  readonly entries: FoundEntries | null;
  /** Who was signed in. Null when nobody was, and where no rule says how to tell. */
  readonly account: Omit<Account, 'seenAt'> | null;
}

/** What an earlier look at the same visit did, when the page may not have been all there. */
export interface EarlierLook {
  readonly at: number;
  /** The version it made. The next look replaces it. */
  readonly made: number | null;
}

/** The page as it looked, which is only taken when there is something new. */
export interface Copy {
  /** A JPEG. */
  readonly picture: Buffer | null;
  /** The page itself first. */
  readonly files: readonly SavedFile[];
}

export interface Kept {
  readonly version: number;
  /** The first of a page is neither the same nor changed. */
  readonly kind: 'first' | 'same' | 'changed';
  readonly changes: Changes | null;
}

export interface Limits {
  readonly versionsPerPage: number;
  readonly bytes: number;
}

/** A watch as it is stored. Whether it runs, and as whom, others know. */
export interface DueWatch extends Omit<PageWatch, 'checking' | 'signedIn'> {
  /** How many checks in a row brought nothing. */
  readonly failures: number;
}

/** Finds pages by their text. It reads the versions by itself, and only has to know when. */
export interface TextIndex {
  /** How much of the disk it needs. */
  readonly bytes: number;
  /** The versions of these pages are not what they were. `erase` leaves nothing of what is gone. */
  follow(pages: readonly number[], erase?: boolean): Promise<void>;
  clear(): Promise<void>;
}

/**
 * The versions of pages, in a folder of their own that needs nothing else to be
 * understood. What is there to be read is in plain files, for people and for
 * programs. What is only there to show the page again is kept by its content,
 * so a picture on a hundred versions is on the disk once.
 */
export class PageArchive {
  readonly folder: string;
  readonly #db: DatabaseSync;
  readonly #entries: EntryTable;
  #limits: Limits;
  #index: TextIndex | null = null;
  /** Pages with versions that the index does not know yet, or that are gone. */
  readonly #touched = new Set<number>();
  /** One thing after another: what one adds, another may be about to delete. */
  #last: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(folder: string, limits: Limits) {
    this.folder = folder;
    this.#limits = limits;
    mkdirSync(folder, { recursive: true });
    this.#db = new DatabaseSync(join(folder, 'versions.sqlite'), { timeout: 1_000 });
    try {
      this.#db.exec(
        `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;
         PRAGMA secure_delete = ON;`,
      );
      const version = Number(this.#one('PRAGMA user_version')?.user_version);
      if (version > MIGRATIONS.length) throw new Error('Made by a newer version of Gloren.');
      for (const [index, migration] of MIGRATIONS.entries()) {
        if (index < version) continue;
        this.#db.exec(`BEGIN; ${migration} PRAGMA user_version = ${index + 1}; COMMIT;`);
      }
    } catch (error) {
      this.#db.close();
      throw error;
    }
    this.#entries = new EntryTable(this.#db);
  }

  /** A damaged archive must not stop the browser. It is set aside, and a new one begins. */
  static open(folder: string, limits: Limits): PageArchive {
    try {
      return new PageArchive(folder, limits);
    } catch (error) {
      const aside = `${folder}${ASIDE}${Date.now()}`;
      console.warn(`[versions] ${(error as Error).message} Set aside as ${aside}`);
      renameSync(folder, aside);
      return new PageArchive(folder, limits);
    }
  }

  useIndex(index: TextIndex): void {
    this.#index = index;
  }

  /** Finish what has begun. Nothing begins after that. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#last;
    this.#db.close();
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    if (this.#closed) return Promise.reject(new Error('Gloren is closing.'));
    const result = this.#last.then(work).finally(() => {
      if (this.#touched.size > 0) void this.#index?.follow([...this.#touched]);
      this.#touched.clear();
    });
    this.#last = result.catch(() => {});
    return result;
  }

  #one(sql: string, ...values: Value[]): Row | undefined {
    return this.#db.prepare(sql).get(...values) as Row | undefined;
  }
  #all(sql: string, ...values: Value[]): Row[] {
    return this.#db.prepare(sql).all(...values) as Row[];
  }
  #run(sql: string, ...values: Value[]): number {
    return Number(this.#db.prepare(sql).run(...values).lastInsertRowid);
  }
  #together<T>(work: () => T): T {
    this.#db.exec('BEGIN');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  // Keeping

  /** Keep what was read, if it is new. `takeCopy` is only asked then. */
  keep(
    look: Look,
    takeCopy: () => Promise<Copy | null> = async () => null,
    earlier: EarlierLook | null = null,
  ): Promise<Kept> {
    return this.#next(async () => {
      const kept = await this.#keep(look, takeCopy, earlier);
      // Only now: until here, "seen before" means before this visit.
      if (look.entries) this.#record(look, look.entries, kept.changes?.entries?.removed);
      if (look.account) this.#entries.addAccount(look.account, look.at);
      return kept;
    });
  }

  async #keep(
    look: Look,
    takeCopy: () => Promise<Copy | null>,
    earlier: EarlierLook | null,
  ): Promise<Kept> {
    const [latest, before] = this.#all(
      `SELECT v.*, p.folder AS page_folder FROM versions v JOIN pages p ON p.id = v.page
       WHERE p.address = ? AND v.source = ? ORDER BY v.at DESC, v.id DESC LIMIT 2`,
      ...[look.address, look.source],
    );
    const since = earlier?.at ?? look.at;
    const early = latest && latest.id === earlier?.made ? latest : null;
    if (early && (await this.#compare(early, look, since))?.same) {
      return this.#seenAgain(early, look);
    }

    const last = early ? before : latest;
    const compared = last ? await this.#compare(last, look, since) : null;
    if (last && compared?.same) {
      const again = await this.#seenAgain(last, look);
      if (early) await this.#drop([Number(early.id)]);
      return again;
    }
    const changes = compared?.changes ?? null;
    const version = await this.#write(look, last ?? null, changes, await takeCopy());
    if (early) await this.#drop([Number(early.id)]);
    await this.#trim(look.address);
    return { version, kind: changes ? 'changed' : 'first', changes };
  }

  /** By their entries where both have some. Else the page changed in another way, or the rule fails. */
  async #compare(
    version: Row,
    look: Look,
    since: number,
  ): Promise<{ changes: Changes; same: boolean } | null> {
    const { address, source, entries } = look;
    const before = entries && (await this.#entriesOf(version));
    if (entries && before) {
      const wasThere = this.#entries.wasThere(entries, { address, source, before: since });
      const changes = entryChanges(before, entries, wasThere, address);
      if (changes) return { changes, same: isSame(changes) };
    }
    const text = await this.#textOf(version);
    if (text === null) return null;
    const changes = changesBetween(text, look.text);
    return { changes, same: isSame(changes) };
  }

  async #seenAgain(version: Row, look: Look): Promise<Kept> {
    const id = Number(version.id);
    this.#run('UPDATE versions SET seen_at = ? WHERE id = ?', look.at, id);
    const { entries } = look;
    const before = entries && (await this.#entriesOf(version));
    // There was no rule yet, or another one. The next look is compared with what this one found.
    const isOther = before?.rule !== entries?.rule;
    // What is beside the list is not compared, and often comes late.
    const hasMore =
      entries?.beside.length && JSON.stringify(entries.beside) !== JSON.stringify(before?.beside);
    if (entries && (isOther || hasMore)) {
      const path = join(this.#folderOf(version), ENTRIES_FILE);
      const freed = await sizeOf(path);
      const content = entriesFile(
        before && !isOther ? { ...before, beside: entries.beside } : entries,
      );
      await writeFile(path, content);
      this.#run(
        'UPDATE versions SET bytes = bytes + ? WHERE id = ?',
        ...[Buffer.byteLength(content) - freed, id],
      );
    }
    return { version: id, kind: 'same', changes: null };
  }

  /** Add entries that were on a page since it was looked at. Returns how many are new to Gloren. */
  addEntries(
    page: Pick<Look, 'address' | 'title' | 'source' | 'at'>,
    found: FoundEntries,
  ): Promise<number> {
    return this.#next(async () => this.#record(page, found));
  }

  #record(
    { address, title, source, at }: Pick<Look, 'address' | 'title' | 'source' | 'at'>,
    found: FoundEntries,
    gone: readonly string[] = [],
  ): number {
    return this.#together(() =>
      this.#entries.record(this.#pageId(address, title), source, found, at, gone),
    );
  }

  #entriesOf(version: Row): Promise<FoundEntries | null> {
    return readFile(join(this.#folderOf(version), ENTRIES_FILE), 'utf8').then(
      entriesIn,
      () => null,
    );
  }

  #textOf(version: Row): Promise<string | null> {
    return readFile(join(this.#folderOf(version), 'page.md'), 'utf8').then(textIn, () => null);
  }

  #folderOf(version: Row): string {
    return join(this.folder, 'sites', String(version.page_folder), String(version.folder));
  }

  #pageId(address: string, title: string): number {
    const page = this.#one('SELECT id FROM pages WHERE address = ?', address);
    if (page) {
      if (title) this.#run('UPDATE pages SET title = ? WHERE id = ?', title, Number(page.id));
      return Number(page.id);
    }
    return this.#run(
      'INSERT INTO pages (address, folder, title) VALUES (?, ?, ?)',
      ...[address, folderOf(address), title],
    );
  }

  /** All files first, then the entry that makes them count. What a crash leaves, `tidy` removes. */
  async #write(
    look: Look,
    last: Row | null,
    changes: Changes | null,
    copy: Copy | null,
  ): Promise<number> {
    const pageFolder = join(this.folder, 'sites', folderOf(look.address));
    let folder = stampOf(look.at);
    for (let count = 2; existsSync(join(pageFolder, folder)); count += 1) {
      folder = `${stampOf(look.at)}-${count}`;
    }
    const contents: [string, string | Buffer][] = [
      ['page.md', pageFile(look)],
      ['data.json', `${JSON.stringify({ ...look.data, address: look.address }, null, 2)}\n`],
    ];
    if (changes && last) {
      contents.push(['changes.md', changesFile(look, Number(last.seen_at), changes)]);
    }
    if (look.entries) contents.push([ENTRIES_FILE, entriesFile(look.entries)]);
    if (copy?.picture) contents.push(['picture.jpg', copy.picture]);

    const about = join(this.folder, 'README.md');
    // A newer Gloren may have more to say.
    const said = await readFile(about, 'utf8').catch(() => null);
    if (said !== ABOUT_THIS_FOLDER) await writeFile(about, ABOUT_THIS_FOLDER);
    const unfinished = join(pageFolder, `${UNFINISHED}${folder}`);
    await rm(unfinished, { recursive: true, force: true });
    await mkdir(unfinished, { recursive: true });
    let bytes = 0;
    for (const [name, content] of contents) {
      await writeFile(join(unfinished, name), content);
      bytes += Buffer.byteLength(content);
    }
    const files = copy?.files ?? [];
    const stored = new Map<string, { bytes: number; packed: boolean }>();
    for (const file of files) {
      if (!stored.has(file.hash)) stored.set(file.hash, await this.#storeFile(file));
    }
    await rename(unfinished, join(pageFolder, folder));

    return this.#together(() => {
      const page = this.#pageId(look.address, look.title);
      const version = this.#run(
        `INSERT INTO versions (page, source, url, title, folder, at, seen_at, bytes, changes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...[page, look.source, look.url, look.title, folder, look.at, look.at, bytes],
        changes && JSON.stringify(changes),
      );
      for (const [hash, { bytes, packed }] of stored) {
        this.#run('INSERT OR REPLACE INTO files VALUES (?, ?, ?)', hash, bytes, packed ? 1 : 0);
      }
      for (const { url, type, hash } of files) {
        this.#run('INSERT INTO version_files VALUES (?, ?, ?, ?)', version, url, type, hash);
      }
      this.#touched.add(page);
      return version;
    });
  }

  #pathOf(hash: string): string {
    return join(this.folder, 'files', hash.slice(0, 2), hash);
  }

  async #storeFile({ hash, type, body }: SavedFile): Promise<{ bytes: number; packed: boolean }> {
    const path = this.#pathOf(hash);
    const known = this.#one('SELECT bytes, packed FROM files WHERE hash = ?', hash);
    if (known) {
      // A power cut can leave a file that is too short, and every later version would share it.
      const size = await sizeOf(path);
      if (size > 0 && size === known.bytes) return { bytes: size, packed: known.packed === 1 };
    }
    const smaller = PACKED_TYPES.test(type) ? null : await compress(body);
    const packed = smaller !== null && smaller.length < body.length;
    const content = packed ? smaller : body;
    await mkdir(join(this.folder, 'files', hash.slice(0, 2)), { recursive: true });
    const unfinished = `${path}${UNFINISHED}`;
    await writeFile(unfinished, content);
    await rename(unfinished, path);
    return { bytes: content.length, packed };
  }

  // Limits

  setLimits(limits: Limits): Promise<void> {
    return this.#next(async () => {
      const fewer = limits.versionsPerPage < this.#limits.versionsPerPage;
      this.#limits = limits;
      if (fewer) {
        for (const { address } of this.#all('SELECT address FROM pages')) {
          await this.#trimPage(String(address));
        }
      }
      await this.#trimDisk();
    });
  }

  async #trim(address: string): Promise<void> {
    await this.#trimPage(address);
    await this.#trimDisk();
  }

  async #trimPage(address: string): Promise<void> {
    const old = this.#all(
      `SELECT v.id FROM versions v JOIN pages p ON p.id = v.page WHERE p.address = ?
       ORDER BY v.at DESC, v.id DESC LIMIT -1 OFFSET ?`,
      ...[address, this.#limits.versionsPerPage],
    );
    await this.#drop(old.map(({ id }) => Number(id)));
  }

  /**
   * When the disk is full enough, the versions that were not seen for longest
   * give up their copy first. Their text is small, and is what can be searched.
   * Entries are smaller still, and go last.
   */
  async #trimDisk(): Promise<void> {
    // The index gets smaller only later, when it learns of this. Until then, every version has its share.
    const share = (this.#index?.bytes ?? 0) / Math.max(1, this.#ownSize().versions);
    const isFull = () => {
      const { bytes, versions } = this.#ownSize();
      return bytes + share * versions > this.#limits.bytes;
    };
    const oldest = (having: string) =>
      this.#all(`SELECT id FROM versions WHERE ${having} ORDER BY seen_at, id LIMIT 20`).map(
        ({ id }) => Number(id),
      );
    while (isFull()) {
      const withCopy = oldest('id IN (SELECT version FROM version_files)');
      if (withCopy.length > 0) {
        for (const id of withCopy) await this.#dropCopy(id);
        continue;
      }
      const versions = oldest('1');
      if (versions.length > 0) await this.#drop(versions);
      else if (!this.#entries.forgetOldest(500)) return;
    }
  }

  async #dropCopy(id: number): Promise<void> {
    const hashes = this.#hashesOf(id);
    const version = this.#version(id);
    if (!version) return;
    const picture = join(this.#folderOf(version), 'picture.jpg');
    const freed = await sizeOf(picture);
    this.#together(() => {
      this.#run('DELETE FROM version_files WHERE version = ?', id);
      this.#run('UPDATE versions SET bytes = MAX(0, bytes - ?) WHERE id = ?', freed, id);
    });
    await rm(picture, { force: true });
    await this.#dropUnusedFiles(hashes);
  }

  #hashesOf(version: number): string[] {
    return this.#all('SELECT DISTINCT hash FROM version_files WHERE version = ?', version).map(
      ({ hash }) => String(hash),
    );
  }

  async #dropUnusedFiles(hashes: Iterable<string>): Promise<void> {
    for (const hash of new Set(hashes)) {
      if (this.#one('SELECT 1 FROM version_files WHERE hash = ?', hash)) continue;
      this.#run('DELETE FROM files WHERE hash = ?', hash);
      await rm(this.#pathOf(hash), { force: true });
    }
  }

  async #drop(ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return;
    const hashes = ids.flatMap((id) => this.#hashesOf(id));
    const versions = ids.map((id) => this.#version(id)).filter((version) => version !== undefined);
    const folders = versions.map((version) => this.#folderOf(version));
    for (const { page } of versions) this.#touched.add(Number(page));
    this.#together(() => {
      for (const id of ids) this.#run('DELETE FROM versions WHERE id = ?', id);
      this.#dropEmptyPages();
    });
    for (const folder of folders) {
      // The index may be reading there.
      await rm(folder, { recursive: true, force: true, maxRetries: 3 });
      // Goes only when nothing is left in it.
      await rmdir(dirname(folder)).catch(() => {});
    }
    await this.#dropUnusedFiles(hashes);
  }

  /** A page without versions, entries and a watch would only say that the person was there. */
  #dropEmptyPages(): void {
    this.#entries.forgetUnusedAccounts();
    this.#run(
      `DELETE FROM pages WHERE NOT EXISTS (SELECT 1 FROM versions WHERE page = pages.id)
         AND NOT EXISTS (SELECT 1 FROM watches WHERE page = pages.id)
         AND NOT EXISTS (SELECT 1 FROM sightings WHERE page = pages.id)`,
    );
  }

  // Forgetting

  /** Delete all there is of a page, and stop looking at it. */
  forget(address: string): Promise<void> {
    return this.#next(async () => {
      const page = this.#one('SELECT id, folder FROM pages WHERE address = ?', address);
      if (!page) return;
      const versions = this.#all('SELECT id FROM versions WHERE page = ?', Number(page.id));
      await this.#drop(versions.map(({ id }) => Number(id)));
      this.#together(() => {
        this.#entries.forgetOnlyOn(Number(page.id));
        this.#entries.forgetUnusedAccounts();
        this.#run('DELETE FROM pages WHERE id = ?', Number(page.id));
      });
      await rm(join(this.folder, 'sites', String(page.folder)), { recursive: true, force: true });
      this.#touched.clear();
      await this.#index?.follow([Number(page.id)], true);
      // Here and in the index, what was deleted would else stay readable in the file for a while.
      this.#db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    });
  }

  clear(): Promise<void> {
    return this.#next(async () => {
      // First, so that it does not read while the rest is deleted.
      await this.#index?.clear();
      this.#db.exec(
        'DELETE FROM pages; DELETE FROM entries; DELETE FROM accounts; DELETE FROM files;',
      );
      // Otherwise the deleted rows stay readable in the file.
      this.#db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
      const parent = join(this.folder, '..');
      const aside = (await readdir(parent)).filter((name) => name.includes(ASIDE));
      for (const path of [
        join(this.folder, 'sites'),
        join(this.folder, 'files'),
        ...aside.map((name) => join(parent, name)),
      ]) {
        await rm(path, { recursive: true, force: true, maxRetries: 3 });
      }
    });
  }

  /** Remove what a crash left behind, and forget versions whose files are gone. */
  tidy(): Promise<void> {
    return this.#next(async () => {
      const list = (path: string) => readdir(path).catch((): string[] => []);
      const sites = join(this.folder, 'sites');
      const known = new Map<string, number>();
      for (const version of this.#all(
        'SELECT v.*, p.folder AS page_folder FROM versions v JOIN pages p ON p.id = v.page',
      )) {
        known.set(this.#folderOf(version), Number(version.id));
      }
      for (const site of await list(sites)) {
        for (const page of await list(join(sites, site))) {
          for (const version of await list(join(sites, site, page))) {
            const path = join(sites, site, page, version);
            if (!known.delete(path)) await rm(path, { recursive: true, force: true });
          }
        }
      }
      await this.#drop([...known.values()]);

      const files = new Set(this.#all('SELECT hash FROM files').map(({ hash }) => String(hash)));
      for (const start of await list(join(this.folder, 'files'))) {
        for (const name of await list(join(this.folder, 'files', start))) {
          if (!files.has(name)) await rm(join(this.folder, 'files', start, name), { force: true });
        }
      }
      const unused = this.#all(
        'SELECT hash FROM files WHERE hash NOT IN (SELECT hash FROM version_files)',
      );
      await this.#dropUnusedFiles(unused.map(({ hash }) => String(hash)));
      for (const name of await list(this.folder)) {
        if (name.startsWith(UNFINISHED)) await rm(join(this.folder, name), { force: true });
      }
    });
  }

  /** Where to put something that is not finished. `tidy` removes what stays. */
  unfinishedPath(name: string): string {
    return join(this.folder, `${UNFINISHED}${name}`);
  }

  // Reading

  /** The latest first. */
  versionsOf(address: string): PageVersion[] {
    return this.#all(
      `SELECT v.*, EXISTS (SELECT 1 FROM version_files f WHERE f.version = v.id) AS has_copy
       FROM versions v JOIN pages p ON p.id = v.page WHERE p.address = ?
       ORDER BY v.at DESC, v.id DESC`,
      address,
    ).map((row) => {
      const changes = parseChanges(row.changes);
      return {
        id: Number(row.id),
        at: Number(row.at),
        seenAt: Number(row.seen_at),
        source: row.source as PageVersion['source'],
        changed: changes && countsOf(changes),
        hasCopy: row.has_copy === 1,
      };
    });
  }

  /** What a page said last, and whether it had entries. Null when nothing of it is kept. */
  async latest(
    address: string,
    source: PageVersion['source'],
  ): Promise<{ readonly text: string; readonly hadEntries: boolean } | null> {
    const [latest] = this.#all(
      `SELECT v.*, p.folder AS page_folder FROM versions v JOIN pages p ON p.id = v.page
       WHERE p.address = ? AND v.source = ? ORDER BY v.at DESC, v.id DESC LIMIT 1`,
      ...[address, source],
    );
    const text = latest ? await this.#textOf(latest) : null;
    if (!latest || text === null) return null;
    return { text, hadEntries: (await this.#entriesOf(latest)) !== null };
  }

  /** For the interface: the entries themselves where there are some, and else plain text. */
  async changesOf(id: number): Promise<VersionChanges> {
    const version = this.#version(id);
    const changes = parseChanges(version?.changes);
    if (!version || !changes) return { added: [], removed: [], changed: [] };
    const { kind, entries } = changes;
    const ids = {
      added: entries?.added ?? [],
      removed: entries?.removed ?? [],
      changed: entries?.changed.map(({ id }) => id) ?? [],
    };
    const known =
      kind && entries ? this.#entries.named(entries.site, kind, Object.values(ids).flat()) : null;
    // An entry goes on to change. Here it says what it said then.
    const found = known && (await this.#entriesOf(version));
    const said = new Map(found?.entries.map(({ id, fields }) => [id, fields]));
    const items = (list: 'added' | 'removed' | 'changed') =>
      changes[list].map((line, index): ChangeItem => {
        const id = ids[list][index] ?? '';
        const entry = known?.get(id);
        return {
          text: plainLine(line),
          entry: entry ? { ...entry, fields: { ...entry.fields, ...said.get(id) } } : null,
          fields: (list === 'changed' && entries?.changed[index]?.fields) || [],
        };
      });
    return { added: items('added'), removed: items('removed'), changed: items('changed') };
  }

  #version(id: number): Row | undefined {
    return this.#one(
      'SELECT v.*, p.folder AS page_folder FROM versions v JOIN pages p ON p.id = v.page WHERE v.id = ?',
      id,
    );
  }

  /** How many entries of a page are kept, without those that are gone. */
  countEntries(address: string): number {
    return this.#entries.countOn(address);
  }

  latestEntries(address: string, count: number): KeptEntry[] {
    return this.#entries.latestOn(address, count);
  }

  /**
   * The latest version that has an entry and a copy, or this one if it does, and what its site
   * knows the entry by. Null when there is none, as for a post that only passed by.
   */
  async versionWith(
    entry: number,
    preferred: number | null,
  ): Promise<{
    readonly version: number;
    readonly url: string;
    readonly kind: string;
    readonly key: string;
  } | null> {
    const name = this.#entries.nameOf(entry);
    if (!name) return null;
    const versions = this.#all(
      `SELECT v.*, p.folder AS page_folder FROM sightings s
       JOIN versions v ON v.page = s.page AND v.source = s.source
         AND v.at <= s.last_at AND v.seen_at >= s.first_at
       JOIN pages p ON p.id = v.page
       WHERE s.entry = ? AND EXISTS (SELECT 1 FROM version_files f WHERE f.version = v.id)
       ORDER BY v.id = ? DESC, v.at DESC, v.id DESC LIMIT ${VERSIONS_TRIED}`,
      ...[entry, preferred ?? 0],
    );
    for (const version of versions) {
      const found = await this.#entriesOf(version);
      if (found?.site !== name.site) continue;
      const list = [found, ...found.beside].find(({ kind }) => kind === name.kind);
      if (list?.entries.some(({ id }) => id === name.key)) {
        const { kind, key } = name;
        return { version: Number(version.id), url: String(version.url), kind, key };
      }
    }
    return null;
  }

  findEntries(query: EntryQuery): KeptEntry[] {
    return this.#entries.find(query);
  }

  // Looking up, for AI

  /** The named page and those below it. Null for all there are. */
  #pagesUnder(named: string | null): number[] | null {
    if (named === null) return null;
    return this.#all('SELECT id, address FROM pages').flatMap(({ id, address }) =>
      isUnder(String(address), named) ? [Number(id)] : [],
    );
  }

  lookUpEntries(query: EntryLookup): Omit<EntriesFound, 'keeping'> {
    const accounts = this.#entries.accounts();
    return { ...this.#entries.lookUp(query, this.#pagesUnder(query.page)), accounts };
  }

  /** The changes on pages in a time, as they were found. What came and went again is in two of them. */
  lookUpChanges({ page, since, until, skip }: ChangesLookup): Omit<ChangesFound, 'keeping'> {
    const pages = this.#pagesUnder(page);
    const on = pages ? 'v.page IN (SELECT value FROM json_each(?))' : '?1 IS NULL';
    const place = pages && JSON.stringify(pages);
    const seen = this.#one(
      `SELECT COUNT(DISTINCT v.page) AS pages, MAX(v.seen_at) AS seen_at FROM versions v WHERE ${on}`,
      place,
    );
    const changed = `${on} AND v.changes IS NOT NULL AND v.at >= ? AND v.at < ?`;
    const values = [place, since ?? 0, until ?? Number.MAX_SAFE_INTEGER] as const;
    const total = this.#one(
      `SELECT COUNT(*) AS count FROM versions v WHERE ${changed}`,
      ...values,
    )?.count;
    const changes = this.#all(
      `SELECT v.at, v.source, v.changes, v.title, p.address,
         (SELECT MAX(b.seen_at) FROM versions b
          WHERE b.page = v.page AND b.source = v.source AND b.at < v.at) AS before
       FROM versions v JOIN pages p ON p.id = v.page
       WHERE ${changed} ORDER BY v.at DESC, v.id DESC LIMIT ${FOR_AI} OFFSET ?`,
      ...[...values, skip],
    ).flatMap((row): PageChange[] => {
      const found = parseChanges(row.changes);
      if (!found) return [];
      return [
        {
          address: String(row.address),
          title: String(row.title),
          at: Number(row.at),
          before: row.before === null ? null : Number(row.before),
          source: row.source as PageVersion['source'],
          counts: countsOf(found),
          added: found.added,
          removed: found.removed,
          changed: found.changed,
        },
      ];
    });
    return {
      total: Number(total),
      changes,
      pages: Number(seen?.pages),
      seenAt: seen?.seen_at == null ? null : Number(seen.seen_at),
    };
  }

  forgetEntry(id: number): void {
    this.#together(() => {
      this.#entries.forget(id);
      this.#dropEmptyPages();
    });
  }

  getAccounts(): Account[] {
    return this.#entries.accounts();
  }

  forgetAccount(site: string, name: string): void {
    this.#entries.forgetAccount(site, name);
  }

  /** The files a version shows, by address. Null when only its text is left. */
  copyOf(id: number): {
    readonly url: string;
    readonly title: string;
    readonly at: number;
    read(url: string): Promise<{ type: string; body: Buffer } | null>;
  } | null {
    const version = this.#one('SELECT url, title, at FROM versions WHERE id = ?', id);
    const files = new Map(
      this.#all(
        `SELECT f.url, f.type, f.hash, b.packed FROM version_files f
         JOIN files b ON b.hash = f.hash WHERE f.version = ?`,
        id,
      ).map((row) => [String(row.url), row]),
    );
    if (!version || files.size === 0) return null;
    const url = String(version.url).split('#', 1)[0] ?? '';
    return {
      url,
      title: String(version.title),
      at: Number(version.at),
      read: async (wanted) => {
        const file = files.get(wanted);
        if (!file) return null;
        try {
          const content = await readFile(this.#pathOf(String(file.hash)));
          const body = file.packed === 1 ? await decompress(content) : content;
          return hashOf(body) === file.hash ? { type: String(file.type), body } : null;
        } catch {
          return null;
        }
      },
    };
  }

  size(): VersionsSize {
    const own = this.#ownSize();
    return { ...own, bytes: own.bytes + (this.#index?.bytes ?? 0) };
  }

  /** Without the index. */
  #ownSize(): VersionsSize {
    const row = this.#one(
      `SELECT (SELECT COUNT(DISTINCT page) FROM versions) AS pages,
              (SELECT COUNT(*) FROM versions) AS versions,
              (SELECT IFNULL(SUM(bytes), 0) FROM versions)
                + (SELECT IFNULL(SUM(bytes), 0) FROM files) AS bytes`,
    );
    const entries = this.#entries.size();
    return {
      pages: Number(row?.pages),
      versions: Number(row?.versions),
      entries: entries.count,
      bytes: Number(row?.bytes) + entries.bytes,
    };
  }

  // Watching

  watch(address: string, title: string, every: CheckEvery, notify: boolean): void {
    this.#together(() => {
      this.#run(
        `INSERT INTO watches (page, every, notify) VALUES (?, ?, ?)
         ON CONFLICT (page) DO UPDATE SET every = excluded.every, notify = excluded.notify`,
        ...[this.#pageId(address, title), every, notify ? 1 : 0],
      );
    });
  }

  stopWatching(address: string): void {
    this.#run(
      'DELETE FROM watches WHERE page IN (SELECT id FROM pages WHERE address = ?)',
      address,
    );
    this.#dropEmptyPages();
  }

  getWatches(address?: string): DueWatch[] {
    return this.#all(
      `SELECT w.*, p.address, p.title FROM watches w JOIN pages p ON p.id = w.page
       WHERE ${address === undefined ? '1' : 'p.address = ?'} ORDER BY p.title, p.address`,
      ...(address === undefined ? [] : [address]),
    ).map((row) => ({
      address: String(row.address),
      title: String(row.title),
      every: Number(row.every) as CheckEvery,
      notify: row.notify === 1,
      checkedAt: row.checked_at === null ? null : Number(row.checked_at),
      changedAt: row.changed_at === null ? null : Number(row.changed_at),
      problem: row.problem as CheckProblem | null,
      failures: Number(row.failures),
    }));
  }

  recordCheck(address: string, at: number, result: CheckProblem | 'same' | 'changed'): void {
    const found = result === 'same' || result === 'changed';
    this.#run(
      `UPDATE watches SET checked_at = ?, problem = ?,
         failures = CASE WHEN ? THEN 0 ELSE failures + 1 END,
         changed_at = CASE WHEN ? THEN ? ELSE changed_at END
       WHERE page IN (SELECT id FROM pages WHERE address = ?)`,
      ...[at, found ? null : result, found ? 1 : 0, result === 'changed' ? 1 : 0, at, address],
    );
  }

  /** When a check last found something new, unless the person was on the page since. */
  unseenChange(address: string): number | null {
    const row = this.#one(
      `SELECT w.changed_at FROM watches w JOIN pages p ON p.id = w.page
       WHERE p.address = ? AND w.changed_at > IFNULL(w.seen_at, 0)`,
      address,
    );
    return row ? Number(row.changed_at) : null;
  }

  /** The person is on the page. Returns whether there was something new to see. */
  markSeen(address: string, at: number): boolean {
    if (this.unseenChange(address) === null) return false;
    this.#run(
      'UPDATE watches SET seen_at = ? WHERE page IN (SELECT id FROM pages WHERE address = ?)',
      ...[at, address],
    );
    return true;
  }
}

const ASIDE = '-set-aside-';

const sizeOf = (path: string): Promise<number> =>
  stat(path).then(
    ({ size }) => size,
    () => 0,
  );

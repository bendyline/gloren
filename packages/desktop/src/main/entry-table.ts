import type { DatabaseSync } from 'node:sqlite';
import {
  type Account,
  type EntryFields,
  type EntryKind,
  type EntryLookup,
  type EntryQuery,
  type KeptEntry,
  type PageVersion,
  type Who,
  isEntryKind,
  isWebUrl,
  pageAddress,
} from '@bendyline/gloren';
import type { EntryList, FoundEntries } from './entry-rules.ts';

/**
 * `entries` has each thing once, however many pages it was on. `sightings` has
 * where it was seen and when: the memory behind "is this new here".
 */
export const ENTRY_TABLES = `
  CREATE TABLE entries (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,
    fields TEXT NOT NULL, first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
    url TEXT AS (fields ->> '$.url'), author TEXT AS (fields ->> '$.author'),
    title TEXT AS (fields ->> '$.title'), text TEXT AS (fields ->> '$.text'),
    at INTEGER AS (fields ->> '$.at'), bytes INTEGER AS (octet_length(fields) + 300),
    UNIQUE (site, kind, key)
  ) STRICT;
  CREATE INDEX entries_by_author ON entries (author COLLATE NOCASE);
  CREATE INDEX entries_by_age ON entries (last_seen_at);
  CREATE INDEX entries_by_size ON entries (bytes);
  CREATE TABLE sightings (
    page INTEGER NOT NULL REFERENCES pages (id) ON DELETE CASCADE, source TEXT NOT NULL,
    entry INTEGER NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
    first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, gone_at INTEGER,
    PRIMARY KEY (page, source, entry)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX sightings_by_entry ON sightings (entry);`;

/** What an entry answers, and who the person is on a site. */
export const ANSWER_TABLES = `
  ALTER TABLE entries ADD COLUMN recipient TEXT AS (fields ->> '$.to');
  ALTER TABLE entries ADD COLUMN parent TEXT AS (fields ->> '$.parent');
  CREATE INDEX entries_by_key ON entries (site, key);
  CREATE TABLE accounts (
    site TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, seen_at INTEGER NOT NULL,
    PRIMARY KEY (site, name)
  ) STRICT, WITHOUT ROWID;`;

const AT_ONCE = 100;
/** More than an answer to a model has room for. */
const FOR_AI = 200;

type Source = PageVersion['source'];
type Row = Record<string, unknown>;

const GONE = `(SELECT CASE WHEN MAX(gone_at) > MAX(last_at) THEN MAX(gone_at) END
              FROM sightings WHERE entry = entries.id)`;

/** Something about what an entry answers, wherever that was seen. */
const ofParent = (what: string) => `(SELECT ${what} FROM entries p
  WHERE p.site = entries.site AND p.key = entries.parent AND ${what} IS NOT NULL LIMIT 1)`;
/** With its title, if it has one. Null for one that says nothing. */
const WORDS = `NULLIF(substr(concat_ws(char(10), p.title, p.text), 1, 300), '')`;
/** Whom it answers. Many pages only say which entry it answers, and another one who wrote that. */
const WHOM = `IFNULL(recipient, ${ofParent('p.author')})`;
const isPerson = (name: string) =>
  `EXISTS (SELECT 1 FROM accounts a WHERE a.site = entries.site AND a.name = ${name})`;
/** All that the interface and a model learn about an entry, but not whether it is gone. */
const SHOWN = `entries.*, ${isPerson('author')} AS own, ${WHOM} AS whom,
  ${isPerson(WHOM)} AS to_person, ${ofParent(WORDS)} AS answered`;

const HAS_WORD = `concat_ws(' ', site, title, author, text, fields ->> '$.name',
  fields ->> '$.company', fields ->> '$.team', fields ->> '$.place', fields ->> '$.group') LIKE ? ESCAPE '\\'`;
const HAS_NAME = `fields ->> '$.name' LIKE ? ESCAPE '\\'`;
const NAMED = `(author = ? COLLATE NOCASE OR ${HAS_NAME})`;
/** What one site writes in an address, people know by the name that others of their entries have. */
const ANSWERS_NAMED = `(${WHOM} = ? COLLATE NOCASE
  OR ${WHOM} COLLATE NOCASE IN (SELECT author FROM entries WHERE ${HAS_NAME}))`;
const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const within = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** Conditions that all have to hold, and what goes into them. */
class Conditions {
  readonly #all: string[] = ['1'];
  readonly values: (string | number)[] = [];

  add(condition: string, ...values: (string | number)[]): void {
    this.#all.push(condition);
    this.values.push(...values);
  }

  toString(): string {
    return this.#all.join(' AND ');
  }
}

const textOf = (value: unknown): string | null => (value === null ? null : String(value));

/** Nothing for a kind from a newer Gloren that knows more. */
function entriesOf(rows: readonly Row[]): KeptEntry[] {
  return rows.flatMap((row): KeptEntry[] => {
    const kind = String(row.kind);
    if (!isEntryKind(kind)) return [];
    return [
      {
        id: Number(row.id),
        site: String(row.site),
        kind,
        fields: JSON.parse(String(row.fields)) as EntryFields,
        firstSeenAt: Number(row.first_seen_at),
        lastSeenAt: Number(row.last_seen_at),
        goneAt: row.gone_at === null ? null : Number(row.gone_at),
        own: row.own === 1,
        answers:
          row.whom === null && row.answered === null
            ? null
            : {
                author: textOf(row.whom),
                own: row.to_person === 1,
                words: textOf(row.answered),
              },
      },
    ];
  });
}

/** The entries in the database of the page archive, which decides about transactions. */
export class EntryTable {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Whether an entry was on this page before a moment, seen in the same way. */
  wasThere(
    { site, kind }: FoundEntries,
    page: { readonly address: string; readonly source: Source; readonly before: number },
  ): (id: string) => boolean {
    const query = this.#db.prepare(
      `SELECT 1 FROM entries e JOIN sightings s ON s.entry = e.id JOIN pages p ON p.id = s.page
       WHERE e.site = ? AND e.kind = ? AND e.key = ? AND p.address = ? AND s.source = ?
         AND s.first_at < ?`,
    );
    const { address, source, before } = page;
    return (id) => query.get(site, kind, id, address, source, before) !== undefined;
  }

  /**
   * Add what was found, and return how many of them are new to Gloren. `gone` are those that a
   * comparison missed. A complete list says by itself which are gone.
   */
  record(
    page: number,
    source: Source,
    found: FoundEntries,
    at: number,
    gone: readonly string[] = [],
  ): number {
    const { site, kind, complete } = found;
    // What is beside the list comes last, and so first among the latest finds.
    const added = [found, ...found.beside]
      .map((list) => this.#add(page, source, site, list, at))
      .reduce((all, count) => all + count, 0);
    if (complete) {
      this.#db
        .prepare(
          `UPDATE sightings SET gone_at = ?
           WHERE page = ? AND source = ? AND last_at < ? AND gone_at IS NULL
             AND entry IN (SELECT id FROM entries WHERE site = ? AND kind = ?)`,
        )
        .run(at, page, source, at, site, kind);
    }
    const leave = this.#db.prepare(
      `UPDATE sightings SET gone_at = ? WHERE page = ? AND source = ? AND gone_at IS NULL
         AND entry = (SELECT id FROM entries WHERE site = ? AND kind = ? AND key = ?)`,
    );
    for (const key of complete ? [] : gone) leave.run(at, page, source, site, kind, key);
    return added;
  }

  #add(page: number, source: Source, site: string, list: EntryList, at: number): number {
    const { kind, entries } = list;
    const known = this.#db.prepare(
      'SELECT id FROM entries WHERE site = ? AND kind = ? AND key = ?',
    );
    // What one page leaves out, another may have said.
    const update = this.#db.prepare(
      `UPDATE entries SET fields = json_patch(fields, ?), last_seen_at = MAX(last_seen_at, ?)
       WHERE id = ?`,
    );
    const add = this.#db.prepare(
      `INSERT INTO entries (site, kind, key, fields, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const see = this.#db.prepare(
      `INSERT INTO sightings (page, source, entry, first_at, last_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (page, source, entry) DO UPDATE SET last_at = MAX(last_at, excluded.last_at), gone_at = NULL`,
    );
    let added = 0;
    // The first on the page gets the highest number, so that the latest finds come in its order.
    for (const { id: key, fields } of entries.toReversed()) {
      const said = JSON.stringify(fields);
      const row = known.get(site, kind, key);
      if (row) update.run(said, at, Number(row.id));
      else added += 1;
      const id = row
        ? Number(row.id)
        : Number(add.run(site, kind, key, said, at, at).lastInsertRowid);
      see.run(page, source, id, at, at);
    }
    return added;
  }

  /** How many entries of a page are kept, without those that are gone. */
  countOn(address: string): number {
    const row = this.#db
      .prepare(
        `SELECT COUNT(DISTINCT entry) AS count FROM sightings
         WHERE page IN (SELECT id FROM pages WHERE address = ?) AND gone_at IS NULL`,
      )
      .get(address);
    return Number(row?.count);
  }

  /** A few that are on a page now: the latest written first, or the latest finds. */
  latestOn(address: string, count: number): KeptEntry[] {
    return entriesOf(
      this.#db
        .prepare(
          `SELECT ${SHOWN}, NULL AS gone_at FROM entries
           WHERE id IN (SELECT entry FROM sightings
                        WHERE page IN (SELECT id FROM pages WHERE address = ?) AND gone_at IS NULL)
           ORDER BY at DESC, id DESC LIMIT ?`,
        )
        .all(address, count),
    );
  }

  /** Those that a site knows by these names, by name. */
  named(site: string, kind: EntryKind, keys: readonly string[]): Map<string, KeptEntry> {
    const query = this.#db.prepare(
      `SELECT ${SHOWN}, ${GONE} AS gone_at FROM entries WHERE site = ? AND kind = ? AND key = ?`,
    );
    return new Map(
      keys.flatMap((key) => entriesOf(query.all(site, kind, key)).map((entry) => [key, entry])),
    );
  }

  /** What a site knows an entry by. */
  nameOf(
    id: number,
  ): { readonly site: string; readonly kind: string; readonly key: string } | null {
    const row = this.#db.prepare('SELECT site, kind, key FROM entries WHERE id = ?').get(id);
    return row ? { site: String(row.site), kind: String(row.kind), key: String(row.key) } : null;
  }

  /** The latest finds first. */
  find({ search, kind, before }: EntryQuery): KeptEntry[] {
    const where = new Conditions();
    if (before !== null) where.add('id < ?', before);
    if (kind) where.add('kind = ?', kind);
    for (const word of wordsOf(search)) {
      const [, side, name = ''] = /^(by|to):(.+)$/i.exec(word) ?? [];
      const page = /^on:(.+)$/i.exec(word)?.[1];
      if (side) {
        const who = side.toLowerCase() === 'by' ? 'author' : WHOM;
        if (name.toLowerCase() === 'me') where.add(isPerson(who));
        else where.add(`${who} = ? COLLATE NOCASE`, name.replace(/^@/, ''));
      } else if (page) {
        where.add(
          `id IN (SELECT entry FROM sightings
                  WHERE page IN (SELECT id FROM pages WHERE address = ?))`,
          pageAddress(isWebUrl(page) ? page : `https://${page}`) ?? '',
        );
      } else where.add(HAS_WORD, within(word));
    }
    return entriesOf(
      this.#db
        .prepare(
          `SELECT ${SHOWN}, ${GONE} AS gone_at FROM entries WHERE ${where}
           ORDER BY id DESC LIMIT ${AT_ONCE}`,
        )
        .all(...where.values),
    );
  }

  /**
   * For AI, which needs to know how many there are in all. The latest first, by when they were
   * written, or else first seen. `pages` are those they have to be from, or null for any.
   */
  lookUp(
    { words, author, to, kind, since, until, gone, skip }: EntryLookup,
    pages: readonly number[] | null,
  ): { readonly total: number; readonly entries: KeptEntry[] } {
    const when = 'IFNULL(at, first_seen_at)';
    const where = new Conditions();
    for (const word of wordsOf(words)) where.add(HAS_WORD, within(word));
    const addWho = (who: Who, person: string, named: string) => {
      if (who === 'me') where.add(isPerson(person));
      else where.add(named, who.name, within(who.name));
    };
    if (author) addWho(author, 'author', NAMED);
    if (to) addWho(to, WHOM, ANSWERS_NAMED);
    if (kind) where.add('kind = ?', kind);
    if (since !== null) where.add(`${when} >= ?`, since);
    if (until !== null) where.add(`${when} < ?`, until);
    if (gone !== null) where.add(`${GONE} IS ${gone ? 'NOT ' : ''}NULL`);
    if (pages) {
      where.add(
        'id IN (SELECT entry FROM sightings WHERE page IN (SELECT value FROM json_each(?)))',
        JSON.stringify(pages),
      );
    }
    const rows = this.#db
      .prepare(
        `SELECT ${SHOWN}, found.total, ${GONE} AS gone_at
         FROM (SELECT id, COUNT(*) OVER () AS total, ${when} AS time FROM entries WHERE ${where}
               ORDER BY time DESC, id DESC LIMIT ${FOR_AI} OFFSET ?) AS found
         JOIN entries USING (id) ORDER BY found.time DESC, id DESC`,
      )
      .all(...where.values, skip);
    return { total: Number(rows[0]?.total ?? 0), entries: entriesOf(rows) };
  }

  // Who the person is

  /** They were signed in with this account. */
  addAccount({ site, name }: Omit<Account, 'seenAt'>, at: number): void {
    this.#db
      .prepare(
        `INSERT INTO accounts (site, name, seen_at) VALUES (?, ?, ?)
         ON CONFLICT (site, name) DO UPDATE SET name = excluded.name, seen_at = MAX(seen_at, excluded.seen_at)`,
      )
      .run(site, name, at);
  }

  /** The one that was used last first. */
  accounts(): Account[] {
    return this.#db
      .prepare('SELECT site, name, seen_at FROM accounts ORDER BY seen_at DESC, site, name')
      .all()
      .map(({ site, name, seen_at }) => ({
        site: String(site),
        name: String(name),
        seenAt: Number(seen_at),
      }));
  }

  forgetAccount(site: string, name: string): void {
    this.#db.prepare('DELETE FROM accounts WHERE site = ? AND name = ?').run(site, name);
  }

  /** Without entries of its site, an account would only say that the person was there. */
  forgetUnusedAccounts(): void {
    this.#db.exec('DELETE FROM accounts WHERE site NOT IN (SELECT site FROM entries)');
  }

  forget(id: number): void {
    this.#db.prepare('DELETE FROM entries WHERE id = ?').run(id);
  }

  /** Forget what was only ever on this page. */
  forgetOnlyOn(page: number): void {
    this.#db
      .prepare(
        `DELETE FROM entries WHERE id IN (SELECT entry FROM sightings WHERE page = ?1)
           AND NOT EXISTS (SELECT 1 FROM sightings WHERE entry = entries.id AND page <> ?1)`,
      )
      .run(page);
  }

  /** Forget those that were not seen for longest. False when there are none. */
  forgetOldest(count: number): boolean {
    const { changes } = this.#db
      .prepare(
        'DELETE FROM entries WHERE id IN (SELECT id FROM entries ORDER BY last_seen_at, id LIMIT ?)',
      )
      .run(count);
    return changes > 0;
  }

  size(): { readonly count: number; readonly bytes: number } {
    const row = this.#db
      .prepare('SELECT COUNT(*) AS count, IFNULL(SUM(bytes), 0) AS bytes FROM entries')
      .get();
    return { count: Number(row?.count), bytes: Number(row?.bytes) };
  }
}

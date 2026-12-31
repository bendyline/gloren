import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  type AdviceRule,
  type Bookmark,
  DEFAULT_SETTINGS,
  type Decision,
  type Download,
  type HistoryEntry,
  type KeepRule,
  type LikesRule,
  SITE_PERMISSIONS,
  SITE_RULES,
  type SetAside,
  type Settings,
  SettingsSchema,
  type SiteDecision,
  type SitePermission,
  type SiteRule,
  type Suggestion,
  isEntryKind,
  isSamePage,
  isWebUrl,
  originOf,
  pageAddress,
} from '@bendyline/gloren';
import { pageNoteId } from './note-names.ts';
import type { RememberedPage } from './notebook-index.ts';

/** Each entry brings the database one version further. Never change one that shipped; add another. */
const MIGRATIONS = [
  `CREATE TABLE pages (
     url TEXT PRIMARY KEY, title TEXT NOT NULL, icon_url TEXT,
     visits INTEGER NOT NULL, typed INTEGER NOT NULL, visited_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX pages_by_time ON pages (visited_at DESC);
   CREATE TABLE visits (
     id INTEGER PRIMARY KEY, url TEXT NOT NULL REFERENCES pages (url) ON DELETE CASCADE,
     at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX visits_by_url ON visits (url);
   CREATE TABLE icons (url TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
   CREATE TABLE bookmarks (
     url TEXT PRIMARY KEY, title TEXT NOT NULL, icon_url TEXT, created_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE decisions (
     origin TEXT NOT NULL, permission TEXT NOT NULL, decision TEXT NOT NULL,
     PRIMARY KEY (origin, permission)
   ) STRICT;
   CREATE TABLE downloads (
     id TEXT PRIMARY KEY, path TEXT NOT NULL, record TEXT NOT NULL, started_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE facts (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`,
  // Sites whose pages the person always or never wants kept.
  'CREATE TABLE keep_rules (origin TEXT PRIMARY KEY, rule TEXT NOT NULL) STRICT;',
  // Sites that Gloren may check with the person's sign-in.
  'CREATE TABLE signed_in_checks (origin TEXT PRIMARY KEY) STRICT;',
  // A bookmark is a page in the notebook now, and this is the id of its note. Without one, it still
  // needs a note. And whether what the person likes on a site goes there, too.
  `ALTER TABLE bookmarks ADD COLUMN note TEXT;
   CREATE TABLE likes_rules (origin TEXT PRIMARY KEY, rule TEXT NOT NULL) STRICT;`,
  // Sites on which AI may recommend by itself, or with a model elsewhere, and posts it set aside.
  `CREATE TABLE advice_rules (
     origin TEXT NOT NULL, rule TEXT NOT NULL, PRIMARY KEY (origin, rule)
   ) STRICT;
   CREATE TABLE set_aside (
     id INTEGER PRIMARY KEY, site TEXT NOT NULL, kind TEXT NOT NULL, entry TEXT NOT NULL,
     fields TEXT NOT NULL, page TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL,
     UNIQUE (site, kind, entry)
   ) STRICT;`,
];

/** Before the address of a picture that stands in for an icon. */
export const PICTURE_ICON = 'picture:';

const PAGE_SIZE = 100;
const MOST_SET_ASIDE = 500;
type Row = Record<string, unknown>;

/** `LIKE` patterns for words that must all occur, with its wildcards taken literally. */
function patterns(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`);
}

const matching = (count: number, table: string) =>
  Array(count)
    .fill(`(${table}.url LIKE ? ESCAPE '\\' OR ${table}.title LIKE ? ESCAPE '\\')`)
    .join(' AND ') || '1';

/**
 * What Gloren itself remembers of a profile, in one SQLite file. Cookies and
 * the data that sites keep are Chromium's, in the folder beside it.
 */
export class ProfileStore {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;',
    );
    const version = Number(this.#one('PRAGMA user_version')?.user_version);
    if (version > MIGRATIONS.length) {
      this.#db.close();
      throw new Error('This profile was made by a newer version of Gloren.');
    }
    for (const [index, migration] of MIGRATIONS.entries()) {
      if (index < version) continue;
      this.#db.exec(`BEGIN; ${migration} PRAGMA user_version = ${index + 1}; COMMIT;`);
    }
  }

  close(): void {
    this.#db.close();
  }

  #one(sql: string, ...values: (string | number | null)[]): Row | undefined {
    return this.#db.prepare(sql).get(...values) as Row | undefined;
  }
  #all(sql: string, ...values: (string | number | null)[]): Row[] {
    return this.#db.prepare(sql).all(...values) as Row[];
  }
  #run(sql: string, ...values: (string | number | null)[]): void {
    this.#db.prepare(sql).run(...values);
  }

  // History

  recordVisit(url: string, title: string, typed: boolean, at = Date.now()): void {
    this.#run(
      `INSERT INTO pages (url, title, visits, typed, visited_at) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT (url) DO UPDATE SET visits = visits + 1, typed = typed + excluded.typed,
         visited_at = excluded.visited_at,
         title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END`,
      ...[url, title, typed ? 1 : 0, at],
    );
    this.#run('INSERT INTO visits (url, at) VALUES (?, ?)', url, at);
  }

  setTitle(url: string, title: string): void {
    this.#run('UPDATE pages SET title = ? WHERE url = ?', title, url);
  }

  setIcon(pageUrl: string, iconUrl: string, data: string): void {
    // An icon that is written into its page has no address, and can be too long for a key.
    const key = iconUrl.startsWith('data:')
      ? `sha256:${createHash('sha256').update(iconUrl).digest('hex')}`
      : iconUrl;
    this.#run('INSERT OR REPLACE INTO icons (url, data) VALUES (?, ?)', key, data);
    this.#run('UPDATE pages SET icon_url = ? WHERE url = ?', key, pageUrl);
    this.#run('UPDATE bookmarks SET icon_url = ? WHERE url = ?', key, pageUrl);
  }

  /** The icon of a page, or else the one that its site had last. A picture only where neither is there. */
  getIcon(pageUrl: string): { readonly url: string; readonly data: string } | null {
    const origin = originOf(pageUrl);
    if (!origin) return null;
    const row = this.#one(
      `SELECT icons.url, icons.data FROM (
         SELECT url, icon_url, visited_at AS at FROM pages
         UNION ALL SELECT url, icon_url, created_at FROM bookmarks
       ) AS known JOIN icons ON icons.url = known.icon_url
       WHERE known.url >= ? AND known.url < ?
       ORDER BY icons.url LIKE '${PICTURE_ICON}%', known.url = ? DESC, known.at DESC LIMIT 1`,
      // All addresses of the site: `0` is the character after `/`.
      ...[`${origin}/`, `${origin}0`, pageUrl],
    );
    return row ? { url: String(row.url), data: String(row.data) } : null;
  }

  getHistory(search: string, before: number | null): HistoryEntry[] {
    const words = patterns(search);
    return this.#all(
      `SELECT pages.*, icons.data AS icon FROM pages LEFT JOIN icons ON icons.url = pages.icon_url
       WHERE ${matching(words.length, 'pages')} AND visited_at < ?
       ORDER BY visited_at DESC LIMIT ${PAGE_SIZE}`,
      ...words.flatMap((word) => [word, word]),
      before ?? Number.MAX_SAFE_INTEGER,
    ).map(toHistoryEntry);
  }

  /** How often the person was on a page, and since when. */
  getVisits(url: string): { count: number; firstAt: number } | null {
    const row = this.#one(
      'SELECT COUNT(*) AS count, MIN(at) AS first FROM visits WHERE url = ?',
      url,
    );
    return row?.count ? { count: Number(row.count), firstAt: Number(row.first) } : null;
  }

  /** Pages the person keeps coming back to, at most one for each site. */
  getFrequent(limit = 8): HistoryEntry[] {
    const seen = new Set<string>();
    return this.#all(
      `SELECT pages.*, icons.data AS icon FROM pages LEFT JOIN icons ON icons.url = pages.icon_url
       ORDER BY typed * 3 + visits DESC, visited_at DESC LIMIT 200`,
    )
      .map(toHistoryEntry)
      .filter(({ url }) => {
        const { origin } = new URL(url);
        return !seen.has(origin) && Boolean(seen.add(origin));
      })
      .slice(0, limit);
  }

  removeHistory(url: string): void {
    this.#run('DELETE FROM pages WHERE url = ?', url);
    this.#run('DELETE FROM set_aside WHERE page = ?', url);
    this.#dropUnusedIcons();
  }

  /** Bookmarks and history that fit what is typed, best first. */
  suggest(text: string, limit = 6): Suggestion[] {
    const words = patterns(text);
    if (words.length === 0) return [];
    // What is typed is most often the start of a host, as in `wiki` for en.wikipedia.org.
    const start = words[0]?.slice(1) ?? '';
    const found = this.#all(
      `SELECT url, title, icon, MAX(marked) AS marked, MAX(score) AS score FROM (
         SELECT p.url, p.title, i.data AS icon, 0 AS marked,
           p.typed * 5 + p.visits
             + CASE WHEN p.url LIKE '%://' || ? ESCAPE '\\' THEN 60
                    WHEN p.url LIKE '%.' || ? ESCAPE '\\' THEN 30 ELSE 0 END
             + 20.0 / (1 + (? - p.visited_at) / 86400000.0) AS score
         FROM pages p LEFT JOIN icons i ON i.url = p.icon_url WHERE ${matching(words.length, 'p')}
         UNION ALL
         SELECT b.url, b.title, i.data, 1, 40
         FROM bookmarks b LEFT JOIN icons i ON i.url = b.icon_url WHERE ${matching(words.length, 'b')}
       ) GROUP BY url ORDER BY score + marked * 25 DESC LIMIT ?`,
      start,
      start,
      Date.now(),
      ...words.flatMap((word) => [word, word]),
      ...words.flatMap((word) => [word, word]),
      limit,
    );
    return found.map((row) => ({
      kind: row.marked ? 'bookmark' : 'history',
      url: String(row.url),
      title: String(row.title),
      icon: textOrNull(row.icon),
    }));
  }

  // Bookmarks

  /** Whether the person remembered a page, by whichever way they came to it. */
  isBookmarked(url: string): boolean {
    const [address, note] = [pageAddress(url), pageNoteId(url)];
    return (
      this.#one('SELECT 1 FROM bookmarks WHERE url IN (?, ?) OR note = ?', url, address, note) !==
      undefined
    );
  }

  /** From here until its note is there, which takes a moment. */
  addBookmark(url: string, title: string): void {
    this.#run(
      `INSERT OR IGNORE INTO bookmarks (url, title, icon_url, created_at)
       VALUES (?, ?, (SELECT icon_url FROM pages WHERE url = ?), ?)`,
      ...[url, title, url, Date.now()],
    );
  }

  /** The note is gone, or never came. */
  removeBookmark(url: string): void {
    this.#run('DELETE FROM bookmarks WHERE url = ? OR note = ?', url, pageNoteId(url));
  }

  /**
   * Make the bookmarks the pages that are in the notebook. What is not there only goes when it was
   * there before, and when the whole notebook could be read. Returns whether anything changed.
   */
  mirrorBookmarks(pages: readonly RememberedPage[], isComplete: boolean): boolean {
    const known = new Map(
      this.#all('SELECT * FROM bookmarks').map((row) => [String(row.url), row] as const),
    );
    const isSame = ({ url, title, id, at }: RememberedPage) => {
      const row = known.get(url);
      return row?.note === id && row.title === title && Number(row.created_at) === at;
    };
    const others = pages.filter((page) => !isSame(page));
    const wanted = new Set(pages.map(({ url }) => url));
    const gone = [...known.values()].filter(
      ({ url, note }) => isComplete && note !== null && !wanted.has(String(url)),
    );
    if (others.length + gone.length === 0) return false;
    this.#db.exec('BEGIN');
    for (const { url, title, id, at } of others) {
      this.#run(
        `INSERT INTO bookmarks (url, title, icon_url, created_at, note)
         VALUES (?, ?, (SELECT icon_url FROM pages WHERE url = ?), ?, ?)
         ON CONFLICT (url) DO UPDATE SET
           title = excluded.title, created_at = excluded.created_at, note = excluded.note`,
        ...[url, title, url, at, id],
      );
    }
    for (const { url } of gone) this.#run('DELETE FROM bookmarks WHERE url = ?', String(url));
    this.#db.exec('COMMIT');
    return true;
  }

  /** Bookmarks without a note. */
  getLooseBookmarks(): Bookmark[] {
    return this.getBookmarks('b.note IS NULL');
  }

  getBookmarks(where: '1' | 'b.note IS NULL' = '1'): Bookmark[] {
    return this.#all(
      `SELECT b.*, i.data AS icon FROM bookmarks b LEFT JOIN icons i ON i.url = b.icon_url
       WHERE ${where} ORDER BY b.created_at DESC`,
    ).map((row) => ({
      note: String(row.note ?? pageNoteId(String(row.url)) ?? ''),
      url: String(row.url),
      title: String(row.title),
      icon: textOrNull(row.icon),
      createdAt: Number(row.created_at),
    }));
  }

  // What sites may do

  getDecision(origin: string, permission: SitePermission): Decision | null {
    const row = this.#one(
      'SELECT decision FROM decisions WHERE origin = ? AND permission = ?',
      ...[origin, permission],
    );
    return row?.decision === 'allow' || row?.decision === 'block' ? row.decision : null;
  }

  setDecision(origin: string, permission: SitePermission, decision: Decision): void {
    this.#run('INSERT OR REPLACE INTO decisions VALUES (?, ?, ?)', origin, permission, decision);
  }

  forgetDecision(origin: string, permission: SitePermission): void {
    this.#run('DELETE FROM decisions WHERE origin = ? AND permission = ?', origin, permission);
  }

  getDecisions(origin?: string): SiteDecision[] {
    return this.#all(
      `SELECT * FROM decisions WHERE ${origin ? 'origin = ?' : '1'} ORDER BY origin, permission`,
      ...(origin ? [origin] : []),
    ).flatMap((row) => {
      const permission = SITE_PERMISSIONS.find((known) => known === row.permission);
      return permission
        ? [{ origin: String(row.origin), permission, decision: row.decision as Decision }]
        : [];
    });
  }

  getKeepRule(origin: string): KeepRule | null {
    const rule = this.#one('SELECT rule FROM keep_rules WHERE origin = ?', origin)?.rule;
    return rule === 'always' || rule === 'never' ? rule : null;
  }

  setKeepRule(origin: string, rule: KeepRule | null): void {
    if (rule) this.#run('INSERT OR REPLACE INTO keep_rules VALUES (?, ?)', origin, rule);
    else this.#run('DELETE FROM keep_rules WHERE origin = ?', origin);
  }

  /** Whether Gloren may use the person's sign-in when it checks pages of a site by itself. */
  checksSignedIn(origin: string): boolean {
    return this.#one('SELECT 1 FROM signed_in_checks WHERE origin = ?', origin) !== undefined;
  }

  setSignedInChecks(origin: string, allowed: boolean): void {
    if (allowed) this.#run('INSERT OR IGNORE INTO signed_in_checks VALUES (?)', origin);
    else this.#run('DELETE FROM signed_in_checks WHERE origin = ?', origin);
  }

  /** Whether what the person likes on a site goes into their notebook. Null until they decide. */
  getLikesRule(origin: string): LikesRule | null {
    const rule = this.#one('SELECT rule FROM likes_rules WHERE origin = ?', origin)?.rule;
    return rule === 'likes' || rule === 'no-likes' ? rule : null;
  }

  setLikesRule(origin: string, rule: LikesRule | null): void {
    if (rule) this.#run('INSERT OR REPLACE INTO likes_rules VALUES (?, ?)', origin, rule);
    else this.#run('DELETE FROM likes_rules WHERE origin = ?', origin);
  }

  /** What AI may do with the posts of a site. */
  hasAdviceRule(origin: string, rule: AdviceRule): boolean {
    return (
      this.#one('SELECT 1 FROM advice_rules WHERE origin = ? AND rule = ?', origin, rule) !==
      undefined
    );
  }

  setAdviceRule(origin: string, rule: AdviceRule, allowed: boolean): void {
    if (allowed) this.#run('INSERT OR IGNORE INTO advice_rules VALUES (?, ?)', origin, rule);
    else this.#run('DELETE FROM advice_rules WHERE origin = ? AND rule = ?', origin, rule);
  }

  getSiteRules(): SiteRule[] {
    return this.#all(
      `SELECT origin, rule FROM keep_rules UNION ALL SELECT origin, rule FROM likes_rules
       UNION ALL SELECT origin, 'signed-in' FROM signed_in_checks
       UNION ALL SELECT origin, rule FROM advice_rules ORDER BY origin, rule`,
    ).flatMap((row) => {
      const rule = SITE_RULES.find((known) => known === row.rule);
      return rule ? [{ origin: String(row.origin), rule }] : [];
    });
  }

  // Posts that AI set aside

  /** `entry` is the id of the post on its site. It is there once, with the latest reason. */
  setAside(entry: string, post: Omit<SetAside, 'id'>): void {
    const { site, kind, fields, page, reason, at } = post;
    this.#run(
      `INSERT INTO set_aside (site, kind, entry, fields, page, reason, at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (site, kind, entry) DO UPDATE SET
         fields = excluded.fields, page = excluded.page, reason = excluded.reason, at = excluded.at`,
      ...[site, kind, entry, JSON.stringify(fields), page, reason, at],
    );
    this.#run(
      `DELETE FROM set_aside WHERE id NOT IN
         (SELECT id FROM set_aside ORDER BY at DESC, id DESC LIMIT ${MOST_SET_ASIDE})`,
    );
  }

  getSetAside(id: number | null = null): (SetAside & { readonly entry: string })[] {
    return this.#all(
      'SELECT * FROM set_aside WHERE ?1 IS NULL OR id = ?1 ORDER BY at DESC, id DESC',
      id,
    ).flatMap((row) => {
      const kind = String(row.kind);
      if (!isEntryKind(kind)) return [];
      return [
        {
          id: Number(row.id),
          site: String(row.site),
          kind,
          entry: String(row.entry),
          fields: JSON.parse(String(row.fields)) as SetAside['fields'],
          page: String(row.page),
          reason: String(row.reason),
          at: Number(row.at),
        },
      ];
    });
  }

  removeSetAside(id: number): void {
    this.#run('DELETE FROM set_aside WHERE id = ?', id);
  }

  // Downloads

  saveDownload(download: Download, path: string): void {
    this.#run(
      'INSERT OR REPLACE INTO downloads VALUES (?, ?, ?, ?)',
      ...[download.id, path, JSON.stringify(download), download.startedAt],
    );
  }

  getDownloads(): { download: Download; path: string }[] {
    return this.#all('SELECT * FROM downloads ORDER BY started_at DESC LIMIT 200').map((row) => ({
      download: JSON.parse(String(row.record)) as Download,
      path: String(row.path),
    }));
  }

  removeDownload(id: string): void {
    this.#run('DELETE FROM downloads WHERE id = ?', id);
  }

  // Everything small

  getFact(key: string): unknown {
    const row = this.#one('SELECT value FROM facts WHERE key = ?', key);
    return row ? JSON.parse(String(row.value)) : null;
  }

  setFact(key: string, value: unknown): void {
    this.#run('INSERT OR REPLACE INTO facts VALUES (?, ?)', key, JSON.stringify(value));
  }

  getSettings(): Settings {
    const saved = SettingsSchema.partial().safeParse(this.getFact('settings') ?? {});
    return { ...DEFAULT_SETTINGS, ...(saved.success ? (saved.data as Partial<Settings>) : {}) };
  }

  changeSettings(changes: Partial<Settings>): Settings {
    const settings = SettingsSchema.parse({ ...this.getSettings(), ...changes });
    this.setFact('settings', settings);
    return settings;
  }

  clear(what: 'history' | 'downloads' | 'permissions'): void {
    const table = { history: 'pages', downloads: 'downloads', permissions: 'decisions' }[what];
    this.#db.exec(`DELETE FROM ${table}`);
    if (what === 'permissions') {
      this.#db.exec(
        `DELETE FROM keep_rules; DELETE FROM signed_in_checks; DELETE FROM likes_rules;
         DELETE FROM advice_rules;`,
      );
    }
    if (what === 'history') {
      this.#db.exec('DELETE FROM set_aside');
      this.#dropUnusedIcons();
    }
    // Otherwise the deleted rows stay readable in the file.
    this.#db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
  }

  #dropUnusedIcons(): void {
    this.#db.exec(
      `DELETE FROM icons WHERE url NOT IN (SELECT icon_url FROM pages WHERE icon_url IS NOT NULL
         UNION SELECT icon_url FROM bookmarks WHERE icon_url IS NOT NULL)`,
    );
  }
}

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);

function toHistoryEntry(row: Row): HistoryEntry {
  return {
    url: String(row.url),
    title: String(row.title),
    icon: textOrNull(row.icon),
    visitedAt: Number(row.visited_at),
    visits: Number(row.visits),
  };
}

/** The page that a person pinned. */
export interface PinnedPage {
  readonly url: string;
  readonly title: string;
}

/** One tab as it is kept between runs. Form contents and scroll positions are left out. */
export interface SavedTab {
  readonly internal: string | null;
  /** Null for a tab that is not pinned. */
  readonly pin: PinnedPage | null;
  readonly entries: readonly { readonly url: string; readonly title: string }[];
  readonly index: number;
}
export interface SavedWindow {
  readonly tabs: readonly SavedTab[];
  readonly active: number;
  readonly bounds: { x: number; y: number; width: number; height: number } | null;
}

/** Before a pin had a page, a tab only said `pinned`. Then it is for the page that is there. */
function pinOf(tab: unknown, current: PinnedPage): PinnedPage | null {
  const { pin, pinned } = (tab ?? {}) as { pin?: Partial<PinnedPage> | null; pinned?: unknown };
  if (typeof pin?.url === 'string') return { url: pin.url, title: String(pin.title ?? '') };
  return pinned === true ? current : null;
}

/** Read what an earlier run saved. Anything unexpected is dropped, so a bad file never stops a start. */
export function parseSavedWindows(value: unknown): SavedWindow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((window: Partial<SavedWindow> | null) => {
    if (!window || !Array.isArray(window.tabs)) return [];
    const tabs = window.tabs.flatMap((tab: Partial<SavedTab> | null) => {
      const entries = (Array.isArray(tab?.entries) ? tab.entries : []).filter(
        (entry) => typeof entry?.url === 'string' && isWebUrl(entry.url),
      );
      const internal = typeof tab?.internal === 'string' ? tab.internal : null;
      if (entries.length === 0 && !internal) return [];
      const index = Math.min(Math.max(0, Number(tab?.index) || 0), Math.max(0, entries.length - 1));
      const url = internal ? `gloren://${internal}` : entries[index]?.url;
      return [
        {
          internal,
          pin: pinOf(tab, { url: url ?? '', title: String(entries[index]?.title ?? '') }),
          entries: entries.map(({ url, title }) => ({ url, title: String(title ?? '') })),
          index,
        },
      ];
    });
    const { x, y, width, height } = window.bounds ?? {};
    const bounds = [x, y, width, height].every(Number.isFinite)
      ? { x: Number(x), y: Number(y), width: Number(width), height: Number(height) }
      : null;
    return tabs.length > 0 ? [{ tabs, active: Number(window.active) || 0, bounds }] : [];
  });
}

/** The last time that a tab was at the pinned page, or else the next. -1 once that fell out of its history. */
export function indexOfPin(
  entries: readonly { readonly url: string }[],
  index: number,
  pin: PinnedPage,
): number {
  const isPin = ({ url }: { readonly url: string }) => isSamePage(url, pin.url);
  const before = entries.slice(0, index + 1).findLastIndex(isPin);
  return before >= 0 ? before : entries.findIndex(isPin);
}

/**
 * How a tab begins the next run. A pinned one shows its own page again, wherever the person went from
 * there. That is still in its history, and mostly one step forward.
 */
export function atStart(tab: SavedTab): SavedTab {
  const { pin, entries, index } = tab;
  if (!pin || !isWebUrl(pin.url)) return tab;
  const found = indexOfPin(entries, index, pin);
  return found >= 0
    ? { ...tab, internal: null, index: found }
    : { ...tab, internal: null, entries: [pin, ...entries], index: 0 };
}

/** What the settings allow versions of pages to take. */
export const archiveLimits = ({ versionsPerPage, versionsDisk }: Settings) => ({
  versionsPerPage,
  bytes: versionsDisk * 1_000_000_000,
});

export const newId = (): string => randomUUID();

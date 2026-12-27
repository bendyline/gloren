import {
  type EntryRule,
  type Keeping,
  type PageEntries,
  originOf,
  pageAddress,
} from '@bendyline/gloren';
import type { WebContents } from 'electron';
import {
  type PageRules,
  type RulesFor,
  foundAccount,
  foundEntries,
  gatheredEntries,
} from './entry-rules.ts';
import type { EarlierLook, Look, PageArchive } from './page-archive.ts';
import { takeCopy } from './page-copy.ts';
import { parseClaims } from './page-info.ts';
import { type PageLook, gatherEntries, readPage } from './page-text.ts';
import type { ProfileStore } from './store.ts';
import type { ArrivedPage, Tab } from './tab.ts';

const SETTLE = { quiet: 1_200, longest: 10_000 };
/** Lists often come well after the page around them. */
const LOOK_AGAIN_MS = 12_000;
const GATHER_EVERY_MS = 4_000;
/** The interface shows a few of the latest entries beside their page. */
const SHOWN_ENTRIES = 3;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms).unref());

/** What `data.json` says about a page. The page can claim anything, so its claims are checked. */
export function lookOf(
  read: PageLook,
  page: Pick<Look, 'address' | 'url' | 'source'>,
  rules: PageRules,
  at = Date.now(),
): Look {
  const { description, author, publishedAt, language } = parseClaims(read.declared, at);
  return {
    ...page,
    at,
    title: read.title
      .replace(/[\s\p{C}]+/gu, ' ')
      .trim()
      .slice(0, 500),
    text: read.text,
    data: {
      url: page.url,
      description,
      author,
      published: publishedAt && new Date(publishedAt).toISOString(),
      language,
      declared: read.declared,
      structured: read.data.map((text): unknown => JSON.parse(text)),
    },
    entries: foundEntries(read.entries, rules.entries, at),
    account: foundAccount(read.account, rules.account),
  };
}

/** Keeps a version of the pages that the person looks at, where they want that, and what is on them. */
export class VersionKeeper {
  readonly #archive: PageArchive;
  readonly #store: ProfileStore;
  readonly #rulesFor: RulesFor;
  readonly #changed: () => void;
  /** Pages that were looked at, and what came of it. */
  readonly #seen = new WeakMap<ArrivedPage, Keeping>();
  /** Pages on which the rule finds nothing. */
  readonly #lost = new WeakSet<ArrivedPage>();

  constructor(archive: PageArchive, store: ProfileStore, rulesFor: RulesFor, changed: () => void) {
    this.#archive = archive;
    this.#store = store;
    this.#rulesFor = rulesFor;
    this.#changed = changed;
  }

  /** Whether this page is kept, and if not, why. */
  keeping(tab: Tab): Keeping {
    const { page } = tab;
    const rule = this.#store.getKeepRule(originOf(tab.webUrl) ?? '');
    if (!this.#store.getSettings().keepVersions) return 'off';
    if (rule === 'never') return 'never';
    if (!page?.ok) return 'nothing';
    if (!page.mayStore && rule !== 'always') return 'site-asks';
    return this.#seen.get(page) ?? 'yes';
  }

  /** What is kept of the things on this page. Null when no rule is for it, or nothing was found. */
  entries(tab: Tab): PageEntries | null {
    const address = pageAddress(tab.webUrl);
    const rule = address && this.#rulesFor(tab.webUrl).entries;
    if (!rule) return null;
    const count = this.#archive.countEntries(address);
    if (count === 0) return null;
    const lost = tab.page !== null && this.#lost.has(tab.page);
    const latest = this.#archive.latestEntries(address, SHOWN_ENTRIES);
    return { kind: rule.kind, count, lost, latest };
  }

  /** The person sees this page. Safe to call often. */
  shown(tab: Tab): void {
    const { page } = tab;
    if (!page || this.#seen.has(page) || this.keeping(tab) !== 'yes') return;
    this.#seen.set(page, 'yes');
    this.#follow(tab, page).catch((error: Error) => console.warn(`[versions] ${error.message}`));
  }

  async #follow(tab: Tab, page: ArrivedPage): Promise<void> {
    const { contents } = tab;
    if (!contents) return;
    const first = await this.#look(tab, page, contents, null);
    if (!first) return;
    await Promise.all([
      wait(LOOK_AGAIN_MS).then(() => this.#look(tab, page, contents, first)),
      this.#gather(tab, page, contents),
    ]);
  }

  /** What was decided meanwhile counts, too. */
  #isWanted(tab: Tab, page: ArrivedPage, contents: WebContents): boolean {
    return (
      tab.page === page && tab.showsPage && tab.contents === contents && this.keeping(tab) === 'yes'
    );
  }

  async #look(
    tab: Tab,
    page: ArrivedPage,
    contents: WebContents,
    earlier: EarlierLook | null,
  ): Promise<EarlierLook | null> {
    const isWanted = () => this.#isWanted(tab, page, contents);
    if (!isWanted()) return null;
    const rules = this.#rulesFor(contents.getURL());
    const read = await readPage(contents, SETTLE, rules);
    if (!isWanted()) return null;
    if (!read?.text || read.secret) {
      this.#seen.set(page, read?.secret ? 'secret' : 'nothing');
      this.#changed();
      return null;
    }
    // What was seen before the person began to write is good enough.
    if (read.typed && earlier) return null;
    const url = contents.getURL();
    const address = pageAddress(url);
    if (!address) return null;
    const look = lookOf(read, { address, url, source: 'visit' }, rules);
    // At the first look, a list may still be on its way.
    if (rules.entries && !look.entries && earlier) this.#lost.add(page);
    const kept = await this.#archive.keep(
      look,
      async () => {
        if (read.writing || !isWanted()) return null;
        const copy = await takeCopy(contents, this.#archive, { picture: !read.typed });
        return isWanted() ? copy : null;
      },
      earlier,
    );
    this.#changed();
    return { at: look.at, made: kept.kind === 'same' ? null : kept.version };
  }

  /** Collect what a list shows while the person goes through it, as long as the page is there. */
  async #gather(tab: Tab, page: ArrivedPage, contents: WebContents): Promise<void> {
    while (tab.page === page && tab.contents === contents) {
      const rule = this.#rulesFor(contents.getURL()).entries;
      // A complete list is all there, and has been read.
      if (!rule || rule.list === 'complete') return;
      if (tab.isInFront && this.#isWanted(tab, page, contents)) {
        const read = await gatherEntries(contents, rule);
        if (this.#isWanted(tab, page, contents)) await this.#add(tab, read, rule);
      }
      await wait(GATHER_EVERY_MS);
    }
  }

  async #add(tab: Tab, read: unknown, rule: EntryRule): Promise<void> {
    let added = 0;
    for (const { url, found } of gatheredEntries(read, rule)) {
      const address = pageAddress(url);
      if (!address || originOf(url) !== originOf(tab.webUrl)) continue;
      const title = url === tab.webUrl ? tab.title : '';
      const page = { address, title, source: 'visit', at: Date.now() } as const;
      added += await this.#archive.addEntries(page, found);
    }
    if (added > 0) this.#changed();
  }
}

import { type OnlyLink, type PageNote, pageAddress } from '@bendyline/gloren';
import type { WebContents } from 'electron';
import { type RulesFor, pickedEntry } from './entry-rules.ts';
import type { NewNote } from './note-file.ts';
import { pageNoteId } from './note-names.ts';
import type { NotebookHost } from './notebook-host.ts';
import type { PageArchive } from './page-archive.ts';
import { parseClaims } from './page-info.ts';
import { capturePage, pageFacts, pickPageEntry } from './page-text.ts';
import { entryNote, picturesFrom } from './picked-notes.ts';
import type { ProfileStore } from './store.ts';
import type { Tab } from './tab.ts';

/** How long pictures may take that the page loads only now. */
const CAPTURE_MS = 6_000;

interface Options {
  readonly notebook: NotebookHost;
  readonly store: ProfileStore;
  readonly archive: PageArchive;
  readonly rulesFor: RulesFor;
  /** The star or the note of a page is another. */
  changed(): void;
}

/** Puts pages into the notebook when the person wants to remember them. */
export class PageMemory {
  readonly #options: Options;
  /** Pages that are being read, by their address, and the id of their note once there is one. */
  readonly #saving = new Map<string, { id: string | null }>();
  readonly #onlyLinks = new Map<string, OnlyLink>();

  constructor(options: Options) {
    this.#options = options;
  }

  /** What the notebook has about the page in a tab. Null for one that could not be in it. */
  async noteOf(tab: Tab): Promise<PageNote | null> {
    const address = tab.showsPage ? pageAddress(tab.webUrl) : null;
    if (!address) return null;
    const note = await this.#options.notebook.noteOfPage(address);
    const isLink = note !== null && note.savedText === null;
    return {
      note,
      saving: this.#saving.has(address),
      onlyLink: isLink ? (this.#onlyLinks.get(note.id) ?? null) : null,
    };
  }

  /** Does nothing when the page is remembered already. */
  async remember(tab: Tab): Promise<void> {
    const { store, changed } = this.#options;
    const address = pageAddress(tab.webUrl);
    if (!address || !tab.contents || store.isBookmarked(tab.webUrl)) return;
    // Reading the page takes a moment, and the star does not wait for it.
    store.addBookmark(address, tab.title);
    changed();
    await this.#save(tab, tab.contents, address, false);
  }

  /** The person wants its text, too, whatever the site asks. */
  async saveText(tab: Tab): Promise<void> {
    const address = pageAddress(tab.webUrl);
    if (address && tab.contents) await this.#save(tab, tab.contents, address, true);
  }

  /** The person removed a note, so what is still being read for it does not count. */
  forget(id: string): void {
    this.#onlyLinks.delete(id);
    for (const [address, saving] of this.#saving) {
      if (saving.id === id) this.#saving.delete(address);
    }
  }

  async #save(tab: Tab, contents: WebContents, address: string, always: boolean): Promise<void> {
    const saving = { id: null as string | null };
    this.#saving.set(address, saving);
    const isWanted = () => this.#saving.get(address) === saving;
    try {
      const isPost = await this.#savePost(contents, address, saving, isWanted);
      if (!isPost) await this.#savePage(tab, contents, address, saving, isWanted, always);
    } finally {
      if (isWanted()) this.#saving.delete(address);
      this.#options.changed();
    }
  }

  /** A page that is about one post is there for the post. False when it is another page. */
  async #savePost(
    contents: WebContents,
    address: string,
    saving: { id: string | null },
    isWanted: () => boolean,
  ): Promise<boolean> {
    const { notebook, store, archive, rulesFor, changed } = this.#options;
    const rule = rulesFor(address).entries;
    if (rule?.kind !== 'post' || !rule.answers?.page) return false;
    const entry = pickedEntry(await pickPageEntry(contents, rule), rule);
    if (!entry) return false;
    const note = { ...entryNote(entry, rule, address), rememberedAt: Date.now() };
    saving.id = note.id;
    if (!isWanted()) return true;
    // The person can write in it while its pictures are still on their way.
    await notebook.keep(note, null, []);
    // The bookmark goes by the address of the post itself.
    if (note.source !== address) store.removeBookmark(address);
    changed();
    const { pictures } = entry;
    const loaded = await picturesFrom(contents, archive, pictures);
    if (!isWanted()) return true;
    const text = typeof entry.fields.text === 'string' ? entry.fields.text : '';
    await notebook.keep(note, { kind: 'post', text, pictures }, loaded);
    return true;
  }

  async #savePage(
    tab: Tab,
    contents: WebContents,
    address: string,
    saving: { id: string | null },
    isWanted: () => boolean,
    always: boolean,
  ): Promise<void> {
    const { notebook, archive, changed } = this.#options;
    const id = pageNoteId(address);
    if (!id) return;
    saving.id = id;
    const isThere = () => !contents.isDestroyed() && pageAddress(contents.getURL()) === address;
    const mayStore = tab.page?.mayStore ?? false;
    const { title } = tab;
    const said = await pageFacts(contents);
    const facts = isThere() ? said : null;
    const { author = null, publishedAt = null } = facts ? parseClaims(facts.declared) : {};
    const note: NewNote = {
      id,
      kind: 'page',
      source: address,
      title: facts?.title || title || address,
      author,
      publishedAt,
      rememberedAt: Date.now(),
    };
    if (!isWanted()) return;
    // The person can write in it while the rest is still on its way.
    await notebook.keep(note, null, []);
    changed();
    const only = (why: OnlyLink) => void this.#onlyLinks.set(id, why);
    if (!always && !mayStore) return only('site-asks');
    if (!always && facts?.secret) return only('secret');

    const read = facts && (await capturePage(contents, CAPTURE_MS));
    if (!read?.html || !isThere()) return only('nothing');
    const loaded = await picturesFrom(contents, archive, read.pictures);
    if (!isWanted()) return;
    await notebook.keep(note, { kind: 'page', html: read.html, url: address }, loaded);
    this.#onlyLinks.delete(id);
  }
}

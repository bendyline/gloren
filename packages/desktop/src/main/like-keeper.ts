import { type EntryRule, originOf } from '@bendyline/gloren';
import { type PickedEntry, type RulesFor, foundMarks } from './entry-rules.ts';
import type { LoadedPicture } from './note-content.ts';
import type { NewNote } from './note-file.ts';
import { entryNoteId } from './note-names.ts';
import type { NotebookHost } from './notebook-host.ts';
import type { PageArchive } from './page-archive.ts';
import { followMarks, marksSince } from './page-text.ts';
import { entryNote, picturesFrom } from './picked-notes.ts';
import type { ProfileStore } from './store.ts';
import type { Tab } from './tab.ts';

/** Most sites show a Like at once, and some only when their server has answered. */
const SOON_MS = 500;
const LATER_MS = 2_000;
const MOST_LATE = 200;

interface Options {
  readonly notebook: NotebookHost;
  readonly store: ProfileStore;
  readonly archive: PageArchive;
  readonly rulesFor: RulesFor;
  /** The person decided something about a site. */
  changed(): void;
}

interface Liked {
  readonly note: NewNote;
  readonly entry: PickedEntry;
  readonly loaded: readonly LoadedPicture[];
}

/**
 * Puts what the person likes on a site into their notebook, once they said yes to that for the
 * site. It looks after they pressed something, which it hears from Electron and not from the page.
 */
export class LikeKeeper {
  readonly #options: Options;
  readonly #timers = new WeakMap<
    Tab,
    { soon?: NodeJS.Timeout | undefined; later?: NodeJS.Timeout }
  >();
  /** Sites where the question is open. */
  readonly #asking = new Map<string, Promise<boolean>>();
  /** Sites where the person closed the question. It does not come again before the next start. */
  readonly #dismissed = new Set<string>();
  /** Liked, and not in the notebook yet. */
  readonly #waiting = new Set<string>();
  /** What could not be written, as while the drive of the notebook is not connected. */
  #late: Liked[] = [];

  constructor(options: Options) {
    this.#options = options;
  }

  /** The person sees this page. Safe to call often. */
  shown(tab: Tab): void {
    const rule = this.#ruleFor(tab);
    if (rule && tab.contents) void followMarks(tab.contents, rule).catch(() => {});
  }

  /** They pressed a button or a key in it. */
  pressed(tab: Tab): void {
    if (!this.#ruleFor(tab)) return;
    const timers = this.#timers.get(tab) ?? {};
    this.#timers.set(tab, timers);
    timers.soon ??= setTimeout(() => {
      timers.soon = undefined;
      this.#look(tab);
    }, SOON_MS);
    clearTimeout(timers.later);
    timers.later = setTimeout(() => this.#look(tab), LATER_MS);
  }

  /** The notebook can be written again, perhaps. */
  retry(): void {
    if (this.#late.length === 0 || this.#options.notebook.state.problem === 'missing') return;
    const late = this.#late;
    this.#late = [];
    void this.#keep(late);
  }

  #ruleFor(tab: Tab): EntryRule | null {
    const origin = tab.showsPage ? originOf(tab.webUrl) : null;
    if (!origin || this.#dismissed.has(origin)) return null;
    const rule = this.#options.rulesFor(tab.webUrl).entries;
    if (!rule?.marks.liked || this.#options.store.getLikesRule(origin) === 'no-likes') return null;
    return rule;
  }

  #look(tab: Tab): void {
    this.#follow(tab).catch((error: Error) => console.warn(`[notebook] ${error.message}`));
  }

  async #follow(tab: Tab): Promise<void> {
    const { notebook, archive } = this.#options;
    const rule = this.#ruleFor(tab);
    const { contents, webUrl: page } = tab;
    const origin = originOf(page);
    if (!rule || !contents || !origin) return;
    const { liked, unliked } = foundMarks(await marksSince(contents), rule);
    for (const id of unliked) {
      const note = entryNoteId(rule.site, rule.kind, id);
      if (this.#waiting.delete(note)) continue;
      // They chose it once, so it stays, and says that they changed their mind.
      const known = notebook.state.notes > 0 ? await notebook.get(note) : null;
      if (known?.likedAt) await notebook.edit(note, null, { unlikedAt: Date.now() });
    }
    if (liked.length === 0) return;
    const likedAt = Date.now();
    const notes = liked.map((entry) => ({
      entry,
      note: { ...entryNote(entry, rule, page), likedAt },
    }));
    for (const { note } of notes) this.#waiting.add(note.id);
    const isAllowed = this.#isAllowed(tab, origin);
    // The page may forget them once they are scrolled away, so this does not wait for the answer.
    const pictures = liked.flatMap((entry) => entry.pictures);
    const loaded = contents.isDestroyed() ? [] : await picturesFrom(contents, archive, pictures);
    const all = notes.map((one) => ({
      ...one,
      loaded: loaded.filter(({ url }) => one.entry.pictures.some((picture) => picture.url === url)),
    }));
    if (await isAllowed) await this.#keep(all);
    else for (const { note } of notes) this.#waiting.delete(note.id);
  }

  async #keep(all: readonly Liked[]): Promise<void> {
    for (const liked of all) {
      const { note, entry, loaded } = liked;
      // Taken back meanwhile.
      if (!this.#waiting.delete(note.id)) continue;
      const text = typeof entry.fields.text === 'string' ? entry.fields.text : '';
      const content = { kind: 'post', text, pictures: entry.pictures } as const;
      try {
        await this.#options.notebook.keep(note, content, loaded);
      } catch (error) {
        console.warn(`[notebook] ${(error as Error).message}`);
        if (this.#late.length >= MOST_LATE) continue;
        this.#waiting.add(note.id);
        this.#late.push(liked);
      }
    }
  }

  #isAllowed(tab: Tab, origin: string): Promise<boolean> {
    const { store, changed } = this.#options;
    const rule = store.getLikesRule(origin);
    if (rule) return Promise.resolve(rule === 'likes');
    const open = this.#asking.get(origin);
    if (open) return open;
    const asking = tab.askLikes(origin).then((answer) => {
      this.#asking.delete(origin);
      if (answer === 'dismiss') this.#dismissed.add(origin);
      if (answer === 'allow' || answer === 'block') {
        store.setLikesRule(origin, answer === 'allow' ? 'likes' : 'no-likes');
        changed();
      }
      return answer === 'allow';
    });
    this.#asking.set(origin, asking);
    return asking;
  }
}

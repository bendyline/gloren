import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  FoundNotes,
  Note,
  NoteChanged,
  NoteLookup,
  NoteQuery,
  NotebookState,
  NotesFound,
} from '@bendyline/gloren';
import { IndexThread } from './index-thread.ts';
import type { Content, LoadedPicture } from './note-content.ts';
import type { NewNote, NoteEdit } from './note-file.ts';
import { pageNoteId } from './note-names.ts';
import type { RememberedPage } from './notebook-index.ts';
import type { Chosen, NotebookPlace, Removal } from './notebook.ts';
import { removeDatabase } from './page-search.ts';
import type { ProfileStore } from './store.ts';

/** What `notebook-thread.ts` does. */
export type NotebookRequest =
  | { readonly kind: 'look' | 'close' }
  | { readonly kind: 'find'; readonly query: NoteQuery }
  | { readonly kind: 'look-up'; readonly query: NoteLookup }
  | { readonly kind: 'get' | 'removal'; readonly id: string }
  | { readonly kind: 'of-page'; readonly address: string }
  | { readonly kind: 'path'; readonly id: string | null }
  | {
      readonly kind: 'keep';
      readonly note: NewNote;
      readonly content: Content | null;
      readonly pictures: readonly LoadedPicture[];
    }
  | {
      readonly kind: 'edit';
      readonly id: string;
      readonly version: string | null;
      readonly edit: NoteEdit;
    }
  | { readonly kind: 'picture'; readonly id: string; readonly name: string }
  | { readonly kind: 'inspect' | 'move'; readonly folder: string }
  | { readonly kind: 'use'; readonly folder: string; readonly isUsual: boolean };

export interface NotebookNews {
  readonly state: NotebookState;
  /** Another number means that something in the notebook is different. */
  readonly changes: number;
  /** All pages that the person remembered, when that is another list than before. */
  readonly remembered: {
    readonly pages: readonly RememberedPage[];
    /** Whether a page that is not in it is not in the notebook. */
    readonly isComplete: boolean;
  } | null;
}

/** A younger bookmark may only wait for its page to be read. */
const LOOSE_AFTER_MS = 60_000;

/** Where the person's notebook is, if they chose another folder than the usual one. */
const FOLDER_FACT = 'notebook-folder';

/** Where Gloren keeps what is the person's, and not only for itself: `$GLOREN_HOME` or `~/.gloren`. */
export function glorenHome(env: NodeJS.ProcessEnv = process.env): string {
  const wanted = env.GLOREN_HOME;
  return wanted && isAbsolute(wanted) ? wanted : join(homedir(), '.gloren');
}

const threadFor = (place: NotebookPlace): Worker =>
  new Worker(new URL('./notebook-thread.js', import.meta.url), { workerData: place });

interface Options {
  readonly store: ProfileStore;
  /** The file of the index. */
  readonly index: string;
  readonly home: string;
  /** Move a file or a folder to the recycle bin. */
  trash(path: string): Promise<void>;
  /** Something in the notebook is different, or its state. */
  changed(): void;
  readonly newThread?: (place: NotebookPlace) => Worker;
}

/**
 * The notebook, for the rest of the app. The files, the index and all that understands Markdown are
 * in a thread of their own. Here is only what needs the profile or the system.
 */
export class NotebookHost {
  readonly #options: Options;
  readonly #thread: IndexThread<NotebookRequest, NotebookNews>;
  #state: NotebookState;
  #told = '';

  constructor(options: Options) {
    this.#options = options;
    const { index, newThread = threadFor, changed } = options;
    this.#state = { folder: this.#place.folder, notes: 0, waiting: 0, problem: null };
    this.#thread = new IndexThread({
      name: 'notebook',
      isOff: 'The notebook cannot be used now. Start Gloren again.',
      newThread: () => newThread(this.#place),
      startOver: () => removeDatabase(index),
      onNews: ({ state, changes, remembered }) => {
        this.#state = state;
        const isNew = remembered !== null && this.#mirror(remembered);
        const mark = JSON.stringify([state, changes]);
        if (!isNew && mark === this.#told) return;
        this.#told = mark;
        changed();
      },
    });
  }

  get #place(): NotebookPlace {
    const { store, index, home } = this.#options;
    const chosen = store.getFact(FOLDER_FACT);
    const isUsual = typeof chosen !== 'string' || !isAbsolute(chosen);
    return { folder: isUsual ? join(home, 'notebook') : chosen, isUsual, index };
  }

  get state(): NotebookState {
    return this.#state;
  }

  start(): void {
    this.#thread.start();
  }

  close(): Promise<void> {
    return this.#thread.close({ kind: 'close' });
  }

  /** The files may have changed, as when the person comes back from another program. */
  look(): void {
    if (this.#thread.isRunning) void this.#thread.ask({ kind: 'look' }).catch(() => {});
  }

  // Bookmarks are the pages that the person remembered. The profile has a list of them, because
  // the address bar and the star cannot wait for a thread.

  #isMovingOver = false;
  #mirror({ pages, isComplete }: NonNullable<NotebookNews['remembered']>): boolean {
    const { store } = this.#options;
    const isNew = store.mirrorBookmarks(pages, isComplete);
    if (isComplete && !this.#isMovingOver) void this.#moveOver();
    return isNew;
  }

  /** Bookmarks from before there was a notebook, or whose note could not be written, get one. */
  async #moveOver(): Promise<void> {
    const loose = this.#options.store.getLooseBookmarks();
    this.#isMovingOver = true;
    try {
      for (const { url, title, createdAt } of loose) {
        const id = pageNoteId(url);
        if (!id || Date.now() - createdAt < LOOSE_AFTER_MS) continue;
        const note = { id, kind: 'page', source: url, title: title || url } as const;
        await this.keep({ ...note, rememberedAt: createdAt }, null, []);
      }
    } catch (error) {
      // They stay bookmarks, and the next start tries again.
      console.warn(`[notebook] ${(error as Error).message}`);
    } finally {
      this.#isMovingOver = false;
    }
  }

  // Notes

  find(query: NoteQuery): Promise<NotesFound> {
    return this.#thread.ask({ kind: 'find', query }) as Promise<NotesFound>;
  }

  lookUp(query: NoteLookup): Promise<Omit<FoundNotes, 'keeping'>> {
    return this.#thread.ask({ kind: 'look-up', query }) as Promise<Omit<FoundNotes, 'keeping'>>;
  }

  get(id: string): Promise<Note | null> {
    return this.#thread.ask({ kind: 'get', id }) as Promise<Note | null>;
  }

  /** The note of a page or a post that has this address. */
  noteOfPage(address: string): Promise<Note | null> {
    return this.#thread.ask({ kind: 'of-page', address }) as Promise<Note | null>;
  }

  keep(note: NewNote, content: Content | null, pictures: readonly LoadedPicture[]): Promise<Note> {
    return this.#thread.ask({ kind: 'keep', note, content, pictures }) as Promise<Note>;
  }

  edit(id: string, version: string | null, edit: NoteEdit): Promise<NoteChanged | null> {
    return this.#thread.ask({ kind: 'edit', id, version, edit }) as Promise<NoteChanged | null>;
  }

  removal(id: string): Promise<Removal | null> {
    return this.#thread.ask({ kind: 'removal', id }) as Promise<Removal | null>;
  }

  /** Move a note to the recycle bin, with the pictures that only it shows. */
  async remove({ notes, pictures }: Removal): Promise<void> {
    const { trash } = this.#options;
    try {
      for (const path of [...notes, ...pictures]) await trash(path);
    } finally {
      await this.#thread.ask({ kind: 'look' });
    }
  }

  picture(id: string, name: string): Promise<string | null> {
    return this.#thread.ask({ kind: 'picture', id, name }) as Promise<string | null>;
  }

  /** The file of a note, or without one the folder. */
  pathOf(id: string | null): Promise<string | null> {
    return this.#thread.ask({ kind: 'path', id }) as Promise<string | null>;
  }

  // Moving

  inspect(folder: string): Promise<Chosen> {
    return this.#thread.ask({ kind: 'inspect', folder }) as Promise<Chosen>;
  }

  /** Returns what went to the recycle bin, or null when the old folder had to stay. */
  async move(folder: string): Promise<{ readonly renamed: number; readonly left: string | null }> {
    const { store, trash } = this.#options;
    const before = this.#place.folder;
    const renamed = (await this.#thread.ask({ kind: 'move', folder })) as number;
    store.setFact(FOLDER_FACT, folder);
    // It is all in the new place, so nothing is lost when this fails.
    const isGone = await trash(before).then(
      () => true,
      () => false,
    );
    return { renamed, left: isGone ? null : before };
  }

  /** Use a folder as it is, in place of one that is lost. Null is the usual one. */
  async use(folder: string | null): Promise<void> {
    const { store, home } = this.#options;
    await this.#thread.ask({
      kind: 'use',
      folder: folder ?? join(home, 'notebook'),
      isUsual: folder === null,
    });
    store.setFact(FOLDER_FACT, folder);
  }
}

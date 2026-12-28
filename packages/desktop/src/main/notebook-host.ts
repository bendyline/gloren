import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  FoundNote,
  FoundNotes,
  Note,
  NoteChanged,
  NoteLookup,
  NoteQuery,
  NotebookState,
  NotesFound,
} from '@bendyline/gloren';
import { z } from 'zod';
import { IndexThread } from './index-thread.ts';
import type { Meaning } from './meaning.ts';
import type { Content, LoadedPicture } from './note-content.ts';
import type { NewNote, NoteEdit } from './note-file.ts';
import { pageNoteId } from './note-names.ts';
import type {
  DraftSources,
  LearntPart,
  PartToRead,
  PostToRelate,
  RelatedNotes,
  RememberedPage,
} from './notebook-index.ts';
import { NotebookReader } from './notebook-reader.ts';
import type {
  AddedFolder,
  Chosen,
  NotebookPlace,
  NotebookThreadState,
  Removal,
} from './notebook.ts';
import { removeDatabase } from './page-search.ts';
import type { ProfileStore } from './store.ts';
import type { TextModel } from './text-model.ts';

export interface Related {
  readonly posts: readonly RelatedNotes[];
  readonly tags: readonly string[];
}

/** What `notebook-thread.ts` does. */
export type NotebookRequest =
  | { readonly kind: 'look' | 'close' }
  | { readonly kind: 'find'; readonly query: NoteQuery; readonly meaning: Meaning | null }
  | { readonly kind: 'look-up'; readonly query: NoteLookup; readonly meaning: Meaning | null }
  | { readonly kind: 'related'; readonly posts: readonly PostToRelate[] }
  | {
      readonly kind: 'sources';
      readonly text: string;
      readonly from: DraftSources;
      readonly meaning: Meaning | null;
    }
  | { readonly kind: 'unread'; readonly most: number }
  | { readonly kind: 'learn'; readonly parts: readonly LearntPart[] }
  | { readonly kind: 'set-added'; readonly folders: readonly AddedFolder[] }
  | { readonly kind: 'inspect-to-add' | 'begin' | 'folder-path'; readonly folder: string }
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
  readonly state: NotebookThreadState;
  /** How many parts the notes have, and how many of them were read for what they mean. */
  readonly meanings: { readonly total: number; readonly read: number };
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

/** Folders from elsewhere, and what may go into drafts. In the profile, for other computers have other ones. */
const ADDED_FACT = 'notebook-added';
const AddedSchema = z.object({
  notesInDrafts: z.boolean(),
  folders: z.array(
    z.object({
      id: z.string().regex(/^\/[^/]+$/),
      name: z.string(),
      path: z.string(),
      inDrafts: z.boolean(),
    }),
  ),
});
type Added = z.infer<typeof AddedSchema>;

/** Where Gloren keeps what is the person's, and not only for itself: `$GLOREN_HOME` or `~/.gloren`. */
export function glorenHome(env: NodeJS.ProcessEnv = process.env): string {
  const wanted = env.GLOREN_HOME;
  return wanted && isAbsolute(wanted) ? wanted : join(homedir(), '.gloren');
}

/** How long to wait for what a question means: the person types and looks at the list, a model does not. */
const FOR_PERSON_MS = 1_500;
const FOR_AI_MS = 5_000;

const threadFor = (place: NotebookPlace): Worker =>
  new Worker(new URL('./notebook-thread.js', import.meta.url), { workerData: place });

interface Options {
  readonly store: ProfileStore;
  /** The file of the index. */
  readonly index: string;
  readonly home: string;
  /** For what texts mean. The person has to turn it on. */
  readonly model: TextModel;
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
  readonly #reader: NotebookReader;
  #state: NotebookThreadState;
  #added: Added;
  #meanings: NotebookNews['meanings'] = { total: 0, read: 0 };
  #changes = 0;
  #told = '';

  constructor(options: Options) {
    this.#options = options;
    const { store, index, model, newThread = threadFor, changed } = options;
    const added = AddedSchema.safeParse(store.getFact(ADDED_FACT));
    this.#added = added.success ? added.data : { notesInDrafts: false, folders: [] };
    this.#state = {
      ...{ folder: this.#place.folder, notes: 0, waiting: 0, problem: null },
      folders: this.#added.folders.map((folder) => ({ ...folder, notes: 0, problem: null })),
    };
    this.#thread = new IndexThread({
      name: 'notebook',
      isOff: 'The notebook cannot be used now. Start Gloren again.',
      newThread: () => newThread(this.#place),
      startOver: () => removeDatabase(index),
      onNews: ({ state, meanings, changes, remembered }) => {
        this.#state = state;
        this.#meanings = meanings;
        this.#changes = changes;
        this.#tell(remembered !== null && this.#mirror(remembered));
        this.#reader.wake();
      },
    });
    const meanings = () => this.#meanings;
    this.#reader = new NotebookReader({
      ...{ store, model, changed: () => this.#tell(), late: changed },
      notes: {
        get meanings() {
          return meanings();
        },
        unread: (most) => this.#thread.ask({ kind: 'unread', most }) as Promise<PartToRead[]>,
        learn: (parts) => this.#thread.ask({ kind: 'learn', parts }),
      },
    });
  }

  /** Say that something is different, if it is. */
  #tell(isNew = false): void {
    const mark = JSON.stringify([this.#state, this.#changes, this.#reader.state]);
    if (!isNew && mark === this.#told) return;
    this.#told = mark;
    this.#options.changed();
  }

  get #place(): NotebookPlace {
    const { store, index, home } = this.#options;
    const chosen = store.getFact(FOLDER_FACT);
    const isUsual = typeof chosen !== 'string' || !isAbsolute(chosen);
    return {
      ...{ folder: isUsual ? join(home, 'notebook') : chosen, isUsual, index },
      added: this.#added.folders,
    };
  }

  get state(): NotebookState {
    const { folders, notesInDrafts } = this.#added;
    const known = new Map(this.#state.folders.map((folder) => [folder.id, folder]));
    return {
      ...this.#state,
      folders: folders.map((folder) => {
        const { notes = 0, problem = null } = known.get(folder.id) ?? {};
        return { ...folder, notes, problem };
      }),
      notesInDrafts,
      meaning: this.#reader.state,
    };
  }

  start(): void {
    this.#thread.start();
  }

  close(): Promise<void> {
    this.#reader.close();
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

  /** Whether to look for what notes mean, too. For that, a model on this computer reads all of them. */
  useMeaning(on: boolean): void {
    this.#reader.turn(on);
  }

  async #meaningOf(text: string, withinMs: number): Promise<Meaning | null> {
    const [meaning = null] = await this.#reader.of([text], withinMs);
    return meaning;
  }

  async find(query: NoteQuery): Promise<NotesFound> {
    const meaning = await this.#meaningOf(query.search, FOR_PERSON_MS);
    return this.#thread.ask({ kind: 'find', query, meaning }) as Promise<NotesFound>;
  }

  async lookUp(query: NoteLookup): Promise<Omit<FoundNotes, 'keeping'>> {
    const meaning = await this.#meaningOf(query.words, FOR_AI_MS);
    const found = this.#thread.ask({ kind: 'look-up', query, meaning });
    return found as Promise<Omit<FoundNotes, 'keeping'>>;
  }

  /** What it has about posts on a page, for each of them, and the tags that the person uses most. */
  async related(posts: readonly Omit<PostToRelate, 'meaning'>[]): Promise<Related> {
    const texts = posts.map(({ text }) => text);
    const meanings = await this.#reader.of(texts, FOR_AI_MS);
    const all = posts.map((post, index) => ({ ...post, meaning: meanings[index] ?? null }));
    return this.#thread.ask({ kind: 'related', posts: all }) as Promise<Related>;
  }

  /** What the person wrote on a subject, from where they let it go into drafts. */
  async sources(text: string): Promise<readonly FoundNote[]> {
    const allowed = (): DraftSources => {
      const { folders, notesInDrafts: notes } = this.#added;
      return { folders: folders.filter(({ inDrafts }) => inDrafts).map(({ id }) => id), notes };
    };
    const isNone = ({ folders, notes }: DraftSources) => !notes && folders.length === 0;
    if (isNone(allowed())) return [];
    const meaning = await this.#meaningOf(text, FOR_AI_MS);
    // The person may have taken it back meanwhile.
    const from = allowed();
    if (isNone(from)) return [];
    const found = this.#thread.ask({ kind: 'sources', text, from, meaning });
    return found as Promise<readonly FoundNote[]>;
  }

  /** Whether the person lets go into drafts what they wrote in this added folder, or in the notebook. */
  isInDrafts(folder: string | null): boolean {
    const { folders, notesInDrafts } = this.#added;
    if (folder === null) return notesInDrafts;
    return folders.some(({ id, inDrafts }) => id === folder && inDrafts);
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

  // Folders from elsewhere

  async #setAdded(added: Added): Promise<void> {
    this.#added = added;
    this.#options.store.setFact(ADDED_FACT, added);
    await this.#thread.ask({ kind: 'set-added', folders: added.folders });
    this.#options.changed();
  }

  /** How many notes are in a folder. Refuses one that cannot be added, and says why. */
  inspectToAdd(folder: string): Promise<number> {
    return this.#thread.ask({ kind: 'inspect-to-add', folder }) as Promise<number>;
  }

  /** Its files stay where they are. Drafts do not use them until the person says so. */
  async addFolder(path: string): Promise<string> {
    await this.inspectToAdd(path);
    const { folders, notesInDrafts } = this.#added;
    const called = basename(path) || 'Folder';
    const names = new Set(folders.map(({ name }) => name.toLowerCase()));
    let name = called;
    for (let number = 2; names.has(name.toLowerCase()); number += 1) name = `${called} ${number}`;
    const id = `/${randomBytes(4).toString('hex')}`;
    await this.#setAdded({
      notesInDrafts,
      folders: [...folders, { id, name, path, inDrafts: false }],
    });
    return id;
  }

  removeFolder(id: string): Promise<void> {
    const { folders, notesInDrafts } = this.#added;
    return this.#setAdded({
      notesInDrafts,
      folders: folders.filter((folder) => folder.id !== id),
    });
  }

  useInDrafts(id: string | null, inDrafts: boolean): Promise<void> {
    const { folders, notesInDrafts } = this.#added;
    if (id === null) return this.#setAdded({ folders, notesInDrafts: inDrafts });
    return this.#setAdded({
      notesInDrafts,
      folders: folders.map((folder) => (folder.id === id ? { ...folder, inDrafts } : folder)),
    });
  }

  /** Begin a note in an added folder, or in one below it. */
  begin(folder: string): Promise<Note> {
    return this.#thread.ask({ kind: 'begin', folder }) as Promise<Note>;
  }

  folderPath(folder: string): Promise<string | null> {
    return this.#thread.ask({ kind: 'folder-path', folder }) as Promise<string | null>;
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

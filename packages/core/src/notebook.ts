/**
 * The notebook: what the person chose to keep, as Markdown files in a folder of their own.
 * The files are what counts. All that is here is only how Gloren shows and changes them.
 */

/**
 * `note` is one of the person's own. `person` is about somebody who wrote what is in the notebook. It
 * comes along with the first of their posts, so lists leave it out unless somebody asks for it.
 */
export const NOTE_KINDS = ['post', 'page', 'note', 'person'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** A note, as a list shows it. Times are milliseconds since 1970. */
export interface NoteHead {
  /** What tells it from all others, wherever its file is. */
  readonly id: string;
  readonly kind: NoteKind;
  readonly title: string;
  /** Where it is from. Null for a note of the person's own. */
  readonly source: string | null;
  /** The site it is from, such as `x.com`. */
  readonly site: string | null;
  /** Who wrote it, as in an address, and as people see it. */
  readonly author: string | null;
  readonly name: string | null;
  /**
   * Tells them from all others, as in `x.com/person/foobar`. It is also the id of the note about them,
   * if there is one. Null when nobody knows who wrote it, and for the person's own notes.
   */
  readonly person: string | null;
  /** Their picture, as the note about them names it. */
  readonly face: string | null;
  readonly publishedAt: number | null;
  /** When it came into the notebook. */
  readonly savedAt: number;
  /** When the person remembered it, liked it, and took the Like back. */
  readonly rememberedAt: number | null;
  readonly likedAt: number | null;
  readonly unlikedAt: number | null;
  readonly tags: readonly string[];
  /** The beginning of what the person wrote, and of what was saved. Plain text, or empty. */
  readonly own: string;
  readonly saved: string;
  /** Its first picture, as its text names it. */
  readonly picture: string | null;
  /** The name of the folder that the person added and that it is in. Null in the notebook itself. */
  readonly folder: string | null;
  /** Its file, below the folder of the notebook. In an added folder, it begins as `NotebookFolder.id`. */
  readonly file: string;
  /** Other files with the same id, as a sync service makes them. */
  readonly copies: readonly string[];
}

/** A whole note. */
export interface Note extends NoteHead {
  /** What the person wrote. Markdown. */
  readonly ownText: string;
  /** What was saved from the source. Others wrote it. Markdown, or null for only the link. */
  readonly savedText: string | null;
  /** Tells this state of the file from any other. */
  readonly version: string;
}

export interface NoteQuery {
  /** Notes with more of these words come first. Without any, the latest do. */
  readonly search: string;
  readonly kind: NoteKind | null;
  readonly tag: string | null;
  readonly site: string | null;
  /** Only what they wrote, as in `NoteHead.person`. */
  readonly person: string | null;
  /** Only what is in this one, and below it, as in `CountedFolder.id`. */
  readonly folder: string | null;
  /** How many to leave out, because they are there already. */
  readonly skip: number;
}

export interface Counted {
  readonly name: string;
  readonly count: number;
}

/** Somebody who wrote what is in the notebook. */
export interface CountedPerson {
  /** As in `NoteHead.person`. */
  readonly id: string;
  /** Their name as people see it, or else as in an address. */
  readonly name: string;
  readonly author: string;
  readonly site: string | null;
  readonly count: number;
}

/** A folder that the person added to the notebook, or one in it. */
export interface CountedFolder {
  /** As in `/1a2b3c4d/2024`, where the first part is `NotebookFolder.id`. */
  readonly id: string;
  readonly name: string;
  /** Zero for the one that they added. */
  readonly depth: number;
  /** With all that is below it. */
  readonly count: number;
}

export interface NotesFound {
  readonly notes: readonly NoteHead[];
  /** How many fit in all. */
  readonly total: number;
  /** What is in the whole notebook, the most frequent first. */
  readonly kinds: readonly Counted[];
  readonly tags: readonly Counted[];
  readonly sites: readonly Counted[];
  /** Only the first of them, for there can be thousands. */
  readonly people: readonly CountedPerson[];
  /** Those that the person added, each with the folders in it. */
  readonly folders: readonly CountedFolder[];
}

export type NotebookProblem =
  /** It was there, and is not now, as while a drive is not connected. */
  | 'missing'
  /** Some of it cannot be read. */
  | 'unreadable';

/**
 * A folder from elsewhere, such as one with the person's blog. It stays where it is, and shows like a
 * folder of the notebook. All in it counts as notes of their own.
 */
export interface NotebookFolder {
  /** As in `/1a2b3c4d`, which no path in the notebook itself begins like. */
  readonly id: string;
  readonly name: string;
  /** Where it is. */
  readonly path: string;
  readonly notes: number;
  readonly problem: NotebookProblem | null;
  /** Whether what is in it may go into drafts, which others will read. */
  readonly inDrafts: boolean;
}

/** Searching for what notes mean, and not only for their words. */
export interface NotebookMeaning {
  /** Whether the person wants it. A model on this computer reads all their notes for it. */
  readonly isOn: boolean;
  /** How much of the notes it has read, in steps of ten. */
  readonly percent: number;
  /** `other-model`: Gezel has one that Gloren does not know. */
  readonly problem: 'no-ai' | 'other-model' | 'failed' | null;
}

export interface NotebookState {
  readonly folder: string;
  /** Without those about other people, and with those in added folders. */
  readonly notes: number;
  /** How many files still have to be read. */
  readonly waiting: number;
  readonly problem: NotebookProblem | null;
  /** Those that the person added. */
  readonly folders: readonly NotebookFolder[];
  /** The same as `NotebookFolder.inDrafts`, for the person's own notes in the notebook itself. */
  readonly notesInDrafts: boolean;
  readonly meaning: NotebookMeaning;
}

/** Before anything is known, and in a private window. */
export const NO_NOTEBOOK: NotebookState = {
  ...{ folder: '', notes: 0, waiting: 0, problem: null },
  ...{ folders: [], notesInDrafts: false },
  meaning: { isOn: false, percent: 0, problem: null },
};

/**
 * Whether the person wrote what a note is called. Another program that saves a page makes a note with
 * a source, and then the page called it that.
 */
export const isOwnNote = ({ kind, source }: Pick<NoteHead, 'kind' | 'source'>): boolean =>
  kind === 'note' && source === null;

/** The added folder that something is in, by its file or the id of a folder. Null in the notebook. */
export const addedFolderOf = (path: string): string | null => /^\/[^/]+/.exec(path)?.[0] ?? null;

/** What the person changes in a note. What is not named stays as it is. */
export interface NoteChanges {
  readonly title?: string;
  readonly ownText?: string;
  readonly tags?: readonly string[];
}

/** `other`: the file is not what the change was made to, so nothing was written. */
export interface NoteChanged {
  readonly kind: 'saved' | 'other';
  readonly note: Note;
}

/** Why only the link to a page is kept. */
export type OnlyLink =
  /** The site asks browsers not to store its pages, as banks and mail do. */
  | 'site-asks'
  /** It has a field for a password or a card. */
  | 'secret'
  /** There is nothing to read, or it could not be read. */
  | 'nothing';

/** The page in the active tab and the notebook, for the star and the toolbox. */
export interface PageNote {
  /** Null when the page is not in the notebook. */
  readonly note: Note | null;
  /** Gloren still reads the page. */
  readonly saving: boolean;
  readonly onlyLink: OnlyLink | null;
}

/** As in `lamps.example`, for the site of an address. */
export const siteName = (url: string): string =>
  URL.canParse(url) ? new URL(url).host.replace(/^www\./, '') : '';

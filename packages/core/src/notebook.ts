/**
 * The notebook: what the person chose to keep, as Markdown files in a folder of their own.
 * The files are what counts. All that is here is only how Gloren shows and changes them.
 */

export const NOTE_KINDS = ['post', 'page', 'note'] as const;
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
  /** Its file, below the folder of the notebook. */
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
  /** How many to leave out, because they are there already. */
  readonly skip: number;
}

export interface Counted {
  readonly name: string;
  readonly count: number;
}

export interface NotesFound {
  readonly notes: readonly NoteHead[];
  /** How many fit in all. */
  readonly total: number;
  /** What is in the whole notebook, the most frequent first. */
  readonly tags: readonly Counted[];
  readonly sites: readonly Counted[];
}

export type NotebookProblem =
  /** It was there, and is not now, as while a drive is not connected. */
  | 'missing'
  /** Some of it cannot be read. */
  | 'unreadable';

export interface NotebookState {
  readonly folder: string;
  readonly notes: number;
  /** How many files still have to be read. */
  readonly waiting: number;
  readonly problem: NotebookProblem | null;
}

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

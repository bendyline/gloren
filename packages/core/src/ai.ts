import type { Account, ChangeCounts, EntryFields, EntryKind, KeptEntry } from './entries.ts';
import type { PageVersion } from './model.ts';
import type { NoteHead, NoteKind } from './notebook.ts';

// What AI may look up

/** What the person allowed, once and for all chats. Both are off until they say yes. */
export interface AiAccess {
  /** To look through their notebook, and what Gloren keeps from the pages they browsed. */
  readonly browsed: boolean;
  /** The same for a model that does not run on this computer. It only counts with the first. */
  readonly cloud: boolean;
}

export const AI_ACCESS = ['browsed', 'cloud'] as const satisfies readonly (keyof AiAccess)[];
export type AiAccessKind = (typeof AI_ACCESS)[number];

export const NO_AI_ACCESS: AiAccess = { browsed: false, cloud: false };

/** What the person still has to allow before a model may look, or null. */
export function missingAccess({ browsed, cloud }: AiAccess, isLocal: boolean): AiAccessKind | null {
  if (!browsed) return 'browsed';
  return isLocal || cloud ? null : 'cloud';
}

/**
 * The tools that look through the notebook and what was browsed. What they find becomes a part of
 * the chat, and goes to the model again with every question, also to another model.
 */
export const BROWSED_TOOLS = {
  search: 'search_pages',
  find: 'find_entries',
  changes: 'page_changes',
  notebook: 'search_notebook',
} as const;
export const isBrowsedTool = (name: string): boolean =>
  Object.values(BROWSED_TOOLS).some((tool) => tool === name);

export type AiAnswer<Found> =
  | { readonly kind: 'refused'; readonly missing: AiAccessKind }
  | ({ readonly kind: 'found' } & Found);

// What it can ask for. Times are milliseconds since 1970.

/** Somebody, by the name in an address or by the one that people see, or the person who browses. */
export type Who = 'me' | { readonly name: string };

export interface EntryLookup {
  /** Every word has to be in it. */
  readonly words: string;
  readonly author: Who | null;
  /** Whom it answers. */
  readonly to: Who | null;
  /** An address from `pageAddress`: this page and those below it, or a whole site. */
  readonly page: string | null;
  readonly kind: EntryKind | null;
  /** When it was written, or else when Gloren first saw it: from the first on, and before the second. */
  readonly since: number | null;
  readonly until: number | null;
  /** Only what is gone from its page, or only what is not. */
  readonly gone: boolean | null;
  /** How many to leave out, because they were there already. */
  readonly skip: number;
}

export interface EntriesFound {
  /** How many fit in all. */
  readonly total: number;
  /** The latest first. */
  readonly entries: readonly KeptEntry[];
  /** Who the person is, on all sites where Gloren knows it. */
  readonly accounts: readonly Account[];
  /** Whether Gloren keeps anything of the pages that the person visits now. */
  readonly keeping: boolean;
}

export type ChangesLookup = Pick<EntryLookup, 'page' | 'since' | 'until' | 'skip'>;

/** What was different on a page when it was seen again. */
export interface PageChange {
  readonly address: string;
  readonly title: string;
  readonly at: number;
  /** When it was last seen as it was before. */
  readonly before: number | null;
  readonly source: PageVersion['source'];
  readonly counts: ChangeCounts;
  /** Lines of Markdown. Long lists are cut. */
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
}

export interface ChangesFound {
  /** How many changes there are in that time. */
  readonly total: number;
  /** The latest first. */
  readonly changes: readonly PageChange[];
  /** How many pages were looked at, whenever that was, and when the last of them was. */
  readonly pages: number;
  readonly seenAt: number | null;
  readonly keeping: boolean;
}

export interface PageLookup extends ChangesLookup {
  /** What has more of them comes first. Only whole words count. */
  readonly words: string;
}

/** Text that was found on a page, with a little of what is around it. */
export interface FoundText {
  /** The headings above it. */
  readonly headings: readonly string[];
  /** Markdown. */
  readonly text: string;
  /** When Gloren first and last saw it there. */
  readonly from: number;
  readonly seenAt: number;
  /** When it was not there any more. */
  readonly goneAt: number | null;
  readonly source: PageVersion['source'];
}

export interface FoundPage {
  readonly address: string;
  readonly title: string;
  readonly texts: readonly FoundText[];
}

export interface PagesFound {
  /** The best matches first. */
  readonly found: readonly FoundPage[];
  /** Whether there are more after these. */
  readonly more: boolean;
  /** On how many pages the words were looked for. */
  readonly pages: number;
  /** How many pages still have to be read before they can be searched. */
  readonly waiting: number;
  readonly keeping: boolean;
}

/** What to look for in the notebook. The times are about when a note came into it. */
export interface NoteLookup extends PageLookup {
  readonly kind: NoteKind | null;
  readonly tag: string | null;
  /** Who wrote it, as in an address or as people see it. */
  readonly author: string | null;
}

export interface FoundNote
  extends Omit<
    NoteHead,
    'own' | 'saved' | 'picture' | 'file' | 'copies' | 'site' | 'person' | 'face'
  > {
  /** Parts of what the person wrote, and of what others did. Markdown. */
  readonly own: readonly string[];
  readonly saved: readonly string[];
}

export interface FoundNotes {
  /** The best matches first, or without words the latest. */
  readonly found: readonly FoundNote[];
  readonly more: boolean;
  /** How many notes there are in all, and how many files still have to be read. */
  readonly notes: number;
  readonly waiting: number;
  readonly keeping: boolean;
}

/** What a rule found on the page in front, as it is now. */
export interface PageList {
  readonly kind: EntryKind;
  readonly entries: readonly EntryFields[];
}

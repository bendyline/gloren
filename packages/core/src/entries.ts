/**
 * Entries: the things that a page is a list of, such as posts, jobs, links and search results.
 * Rules say where they are on a site (`entry-rules.ts`). What they can hold is
 * decided here, so that a post is a post wherever it comes from.
 */

/**
 * Only another `text` or `time` makes an entry a changed one. A `count` goes up and
 * down by itself, a `label` says something about others, such as the name of an
 * author, and a `url` often carries where the person came from. A `language` is a
 * plain code such as `zh`, whether the site has a code or a name for it.
 */
export type FieldType = 'text' | 'time' | 'label' | 'url' | 'count' | 'language';

interface Kind {
  readonly one: string;
  readonly many: string;
  readonly fields: Readonly<Record<string, FieldType>>;
  /** Without this field it is nothing yet, such as an answer that is still on its way. */
  readonly needs?: string;
}

/** Adding a kind or a field is safe: an older Gloren skips what it does not know. */
export const ENTRY_KINDS = {
  post: {
    one: 'post',
    many: 'posts',
    fields: {
      url: 'url',
      /** As the site writes them in an address, such as `electronjs`. */
      author: 'text',
      name: 'label',
      /** Whom it answers, as in `author`, and what the site knows by this name: a post or a link. */
      to: 'label',
      parent: 'label',
      /** Only where a post has one apart from its text, and may have nothing else, as on Reddit. */
      title: 'text',
      text: 'text',
      /** The community that it was posted to, as people there write it, such as `r/lamps`. */
      group: 'label',
      /** What the site takes the text for, and from what it translated that, if it did. */
      language: 'language',
      translated: 'language',
      /** Whose post it shows inside of it and comments on, as in `author`, and what that one says. */
      quotes: 'label',
      quoted: 'label',
      at: 'time',
      replies: 'count',
      reposts: 'count',
      likes: 'count',
      views: 'count',
    },
  },
  job: {
    one: 'job',
    many: 'jobs',
    fields: {
      url: 'url',
      title: 'text',
      company: 'label',
      team: 'text',
      place: 'text',
      at: 'time',
    },
  },
  link: {
    one: 'link',
    many: 'links',
    fields: {
      url: 'url',
      title: 'text',
      author: 'text',
      at: 'time',
      discussion: 'url',
      points: 'count',
      comments: 'count',
    },
  },
  /** What a search engine found. How it writes about a page depends on the words, and is no change. */
  result: {
    one: 'result',
    many: 'results',
    fields: {
      url: 'url',
      title: 'text',
      /** Of the site, as people know it. */
      name: 'label',
      text: 'label',
    },
  },
  /** What the AI of a search engine says. */
  answer: {
    one: 'answer',
    many: 'answers',
    needs: 'text',
    fields: {
      /** Of the search. */
      url: 'url',
      /** What was asked. */
      title: 'text',
      text: 'text',
    },
  },
} as const satisfies Readonly<Record<string, Kind>>;

export type EntryKind = keyof typeof ENTRY_KINDS;
export const ENTRY_KIND_NAMES = Object.keys(ENTRY_KINDS) as [EntryKind, ...EntryKind[]];

export const isEntryKind = (name: string): name is EntryKind => Object.hasOwn(ENTRY_KINDS, name);

export function fieldType(kind: EntryKind, field: string): FieldType | null {
  const fields: Readonly<Record<string, FieldType>> = ENTRY_KINDS[kind].fields;
  return Object.hasOwn(fields, field) ? (fields[field] ?? null) : null;
}

/** Whether an entry with these fields says anything. */
export function saysSomething(kind: EntryKind, fields: EntryFields): boolean {
  const { needs }: Kind = ENTRY_KINDS[kind];
  return needs === undefined ? Object.keys(fields).length > 0 : fields[needs] !== undefined;
}

/** Texts and addresses as they are, times as milliseconds since 1970. */
export type EntryFields = Readonly<Record<string, string | number>>;

/** An entry that Gloren keeps, for the interface. */
export interface KeptEntry {
  readonly id: number;
  readonly site: string;
  readonly kind: EntryKind;
  readonly fields: EntryFields;
  readonly firstSeenAt: number;
  readonly lastSeenAt: number;
  /** When it was first missing from a list where it should still be, if nothing showed it since. */
  readonly goneAt: number | null;
  /** Whether the person wrote it, with an account that Gloren knows. */
  readonly own: boolean;
  /** Null when it answers nothing, or nobody knows whom. */
  readonly answers: Answered | null;
}

/** What an entry answers. */
export interface Answered {
  /** As in the field `author`. */
  readonly author: string | null;
  /** Whether that is the person. */
  readonly own: boolean;
  /** What it said, if Gloren keeps it, too. */
  readonly words: string | null;
}

/** Who the person is on a site. */
export interface Account {
  readonly site: string;
  /** As in the field `author`. */
  readonly name: string;
  /** When they were last signed in with it. */
  readonly seenAt: number;
}

/** What an entry says otherwise than before. */
export interface FieldChange {
  readonly name: string;
  readonly was: string | number;
  readonly now: string | number;
}

/** All that a post says itself, with its title if it has one. Null when that is nothing. */
export const postWords = ({ title, text }: EntryFields): string | null =>
  [title, text].filter((words) => words !== undefined).join('\n') || null;

/** What it says in the first place, for people: the words of a post or an answer, or a title. */
export function entryWords({ kind, fields }: Pick<KeptEntry, 'kind' | 'fields'>): string {
  const words =
    kind === 'post' ? postWords(fields) : kind === 'answer' ? fields.text : fields.title;
  return String(words ?? '(no text)');
}

/** What to look for among the kept entries. */
export interface EntryQuery {
  /**
   * Every word has to be in it. `by:name` asks for the author, `to:name` for whom it answers,
   * and `on:x.com/name` for a page. `me` is the person, and `@me` somebody of that name.
   */
  readonly search: string;
  readonly kind: EntryKind | null;
  /** The id of the last one that is there already. */
  readonly before: number | null;
}

/** How much changed on a page: lines, or entries of a kind where a rule finds them. */
export interface ChangeCounts {
  readonly kind: EntryKind | null;
  readonly added: number;
  readonly removed: number;
  /** Entries that say something else now. Lines have no such thing: they are gone and new. */
  readonly changed: number;
}

/** As in `2 new, 1 gone`, or `2 new jobs, 1 changed`. */
export function changedOf({ kind, added, removed, changed }: ChangeCounts): string {
  const parts = [
    { count: added, word: 'new' },
    { count: removed, word: 'gone' },
    { count: changed, word: 'changed' },
  ].filter(({ count }) => count > 0);
  return parts
    .map(({ count, word }, index) => {
      const number = count.toLocaleString();
      // Only the first of them says what they are.
      if (!kind || index > 0) return `${number} ${word}`;
      const noun = ENTRY_KINDS[kind][count === 1 ? 'one' : 'many'];
      return word === 'new' ? `${number} new ${noun}` : `${number} ${noun} ${word}`;
    })
    .join(', ');
}

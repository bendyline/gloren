/**
 * The rules that find entries on a site, which are a part of its data. A rule is
 * never code: it can say where something is, and nothing else.
 */
import { z } from 'zod';
import { ENTRY_KINDS, type EntryKind, fieldType, isEntryKind } from './entries.ts';
import { PATH_PATTERN, fitsPath } from './paths.ts';

const Selector = z.string().min(1).max(500);
const Path = z.string().max(200).regex(PATH_PATTERN);

/** Where a value is. A selector alone means the text of the first element that fits. */
export const PlaceSchema = z.union([
  Selector,
  z.strictObject({
    /**
     * Where to look: in the item, in the element after it, or anywhere on the page. `address` is
     * the address of the page itself, for what only that says, such as the words of a search. `id`
     * is the id of the entry, for what follows from that alone.
     */
    from: z.enum(['item', 'next', 'page', 'address', 'id']).optional(),
    /** Look in the closest element around the item that fits this. */
    around: Selector.optional(),
    /** Without it, the element looked in is the one that is meant. */
    at: Selector.optional(),
    /** Leave out what fits this, such as a badge in a title. */
    without: Selector.optional(),
    /** Only an element with the text of this field in it, as the link of whoever that names. */
    says: z.string().min(1).max(40).optional(),
    /** Take this attribute, and not the text. */
    attribute: z
      .string()
      .max(50)
      .regex(/^[a-z][a-z0-9-]*$/)
      .optional(),
    /** The value begins with this, such as `@`, which is left out. */
    starts: z.string().min(1).max(50).optional(),
    /** This is in the value, and is left out with all that comes after it. */
    until: z.string().min(1).max(50).optional(),
    /** The value is an address. Take the part of its path that has a name. */
    path: Path.optional(),
    /** The value is an address. Take what it says after this name, as in `item?id=1`. */
    parameter: z
      .string()
      .max(50)
      .regex(/^[\w-]+$/)
      .optional(),
    /** The value is packed as base64 behind this, as in `u=a1aHR0cHM6…`, where it is `a1`. */
    base64: z.string().max(10).optional(),
    /**
     * The value is a message of Protocol Buffers, packed as base64. Take the number (`sint64`) that
     * these fields lead to, as in `2.1` for the first field of the message in the second.
     */
    protobuf: z
      .string()
      .regex(/^[1-9]\d{0,2}(?:\.[1-9]\d{0,2}){0,4}$/)
      .optional(),
    /** The value is a number that begins with a time: 22 bits below it, since this moment. */
    snowflake: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    /** The value is a time without its zone. This is what the site means, such as `Z`. */
    zone: z
      .string()
      .regex(/^(?:Z|[+-]\d{2}:\d{2})$/)
      .optional(),
    /** Put this before the value at last, as where a page has the number of a post and no address. */
    prepend: z.string().min(1).max(200).optional(),
  }),
]);
export type Place = z.infer<typeof PlaceSchema>;

/** One place, or several, of which the first that has something counts. */
export const PlacesSchema = z.union([PlaceSchema, z.array(PlaceSchema).min(1).max(8)]);
export type Places = z.infer<typeof PlacesSchema>;
export const placesOf = (places: Places | undefined): readonly Place[] =>
  places === undefined ? [] : Array.isArray(places) ? places : [places];

/**
 * `complete`: what is not on the page is gone, as on a list of open jobs.
 * `latest`: the latest is first, as on a profile. It goes on further down, but what
 * is missing between two others is gone.
 * `part`: the page only shows some of them, as a timeline does.
 */
const ListKind = z.enum(['complete', 'latest', 'part']);
export type ListKind = z.infer<typeof ListKind>;

/**
 * How to tell what an entry answers, as in a conversation. The first of these that says
 * something counts. An entry inside another one answers that in any case.
 */
const AnswersSchema = z.strictObject({
  /** Whom it answers, and the id of what it answers, where the entry says so itself. */
  to: PlacesSchema.optional(),
  id: PlacesSchema.optional(),
  /** How deep it is, from 0 on. It answers the closest one before it that is less deep. */
  depth: PlaceSchema.optional(),
  /** Something in an entry that answers the one right before it, such as a line between them. */
  joined: Selector.optional(),
  /** What the whole page is about. What comes after it answers it, if it answers nothing else. */
  page: z
    .strictObject({
      id: PlacesSchema,
      author: PlacesSchema.optional(),
      /** Something after which all else is not about it, such as a heading for other posts. */
      end: Selector.optional(),
    })
    .optional(),
});

/**
 * What a person can do to an entry, and the site then shows on it. `liked` puts it into their
 * notebook, if they want that. AI recommends only what a site has here.
 */
export const MARKS = ['liked', 'reposted'] as const;
export type Mark = (typeof MARKS)[number];

/**
 * Something that is there or not: in an entry, or in the open shadow root of its element, where a
 * selector does not get by itself.
 */
const SignSchema = z.union([Selector, z.strictObject({ shadow: Selector })]);
export type Sign = z.infer<typeof SignSchema>;
const SignsSchema = z.union([SignSchema, z.array(SignSchema).min(1).max(4)]);

/** Where the entries of a kind are on a page, and what they say. */
const LOOK = {
  kind: z.string().min(1).max(40),
  /** Each element that is an entry. */
  item: Selector,
  /** What tells it from all others of its kind on the site, for ever. */
  id: PlacesSchema,
  fields: z.record(z.string().min(1).max(40), PlacesSchema),
};

const Find = z.strictObject({
  ...LOOK,
  /** The pages this is for. All of the site when missing. */
  pages: z.array(Path).min(1).max(50).optional(),
  /** One word, or one for each path, of which the first that fits counts. Then `pages` says nothing more. */
  list: z.union([ListKind, z.record(Path, ListKind)]),
  /** Something on the page that says that what is missing may only be elsewhere, such as a next page. */
  more: Selector.optional(),
  /**
   * What else is on these pages, such as the answer of an AI above the results of a search. It is
   * kept as well, but only the list says whether a page has changed.
   */
  beside: z.array(z.strictObject(LOOK)).min(1).max(4).optional(),
  answers: AnswersSchema.optional(),
  /** Something in an entry that is only there once the person who is signed in did this to it. */
  marks: z.record(z.string().min(1).max(40), SignsSchema).optional(),
  /** The pictures and films that belong to what an entry says, and not to who wrote it. */
  pictures: Selector.optional(),
  /** The picture of whoever wrote it. One in a link counts only if that leads to their own page. */
  face: Selector.optional(),
});

/** The part of a site's data that is about its entries. */
export const EntryRulesSchema = z.strictObject({
  /** Pages to try the rules on. */
  examples: z
    .array(
      z.strictObject({
        url: z.url(),
        /** How many entries they should find there at least. */
        least: z.number().int().min(1),
        /** For how many of them they should find what they answer. */
        answers: z.number().int().min(1).optional(),
      }),
    )
    .max(20),
  /** The first that fits the page counts. */
  finds: z.array(Find).min(1).max(20),
});
export type EntryRules = z.infer<typeof EntryRulesSchema>;

/** A rule that this Gloren can follow. */
export interface EntryRule {
  readonly site: string;
  readonly kind: EntryKind;
  readonly pages: readonly string[] | null;
  readonly list: ListKind;
  readonly more: string | null;
  readonly item: string;
  readonly id: readonly Place[];
  readonly fields: Readonly<Record<string, readonly Place[]>>;
  /** Rules for what else is on the page. They have none of their own. */
  readonly beside: readonly EntryRule[];
  readonly answers: AnswerRule | null;
  /** Any of these is enough. */
  readonly marks: Readonly<Partial<Record<Mark, readonly Sign[]>>>;
  readonly pictures: string | null;
  readonly face: string | null;
  /** The address of somebody's own page on the site, for `profileAt`. */
  readonly profile: string | null;
  /** Whether people there know each other by the field `name`, and not by `author`. */
  readonly byName: boolean;
}

export interface AnswerRule {
  readonly to: readonly Place[];
  readonly id: readonly Place[];
  readonly depth: Place | null;
  readonly joined: string | null;
  readonly page: {
    readonly id: readonly Place[];
    readonly author: readonly Place[];
    readonly end: string | null;
  } | null;
}

function answerRuleOf(answers: z.infer<typeof AnswersSchema>): AnswerRule {
  const { to, id, depth, joined, page } = answers;
  return {
    to: placesOf(to),
    id: placesOf(id),
    depth: depth ?? null,
    joined: joined ?? null,
    page: page
      ? { id: placesOf(page.id), author: placesOf(page.author), end: page.end ?? null }
      : null,
  };
}

/** Somebody's own page on a site, as in `https://x.com/:name`. `name` is as in the field `author`. */
export const profileAt = (page: string, name: string): string =>
  page.replace(':name', () => encodeURIComponent(name));

/** What a rule for something beside a list does without. */
const NOTHING_MORE = {
  pages: null,
  list: 'part',
  more: null,
  beside: [],
  answers: null,
  marks: {},
  pictures: null,
  face: null,
  profile: null,
  byName: false,
} as const;

const knownFields = (kind: EntryKind, fields: Readonly<Record<string, Places>>) =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, places]) =>
      fieldType(kind, name) === null ? [] : [[name, placesOf(places)] as const],
    ),
  );

/** The rules that this Gloren can follow. It leaves out a kind and a field that it does not know. */
export function entryRulesOf(
  site: string,
  { finds }: EntryRules,
  { profile, byName }: Pick<EntryRule, 'profile' | 'byName'>,
): EntryRule[] {
  return finds.flatMap((find): EntryRule[] => {
    const { kind, pages, list, more, id, fields, item } = find;
    const { answers, marks = {}, pictures, face, beside = [] } = find;
    if (!isEntryKind(kind)) return [];
    const rule = {
      site,
      kind,
      more: more ?? null,
      item,
      id: placesOf(id),
      fields: knownFields(kind, fields),
      beside: beside.flatMap(({ kind, item, id, fields }): EntryRule[] =>
        isEntryKind(kind)
          ? [
              {
                ...NOTHING_MORE,
                site,
                kind,
                item,
                id: placesOf(id),
                fields: knownFields(kind, fields),
              },
            ]
          : [],
      ),
      answers: answers && fieldType(kind, 'parent') !== null ? answerRuleOf(answers) : null,
      marks: Object.fromEntries(
        MARKS.flatMap((mark) => (marks[mark] ? [[mark, [marks[mark]].flat()] as const] : [])),
      ),
      pictures: pictures ?? null,
      face: face ?? null,
      profile,
      byName,
    };
    if (typeof list === 'string') return [{ ...rule, pages: pages ?? null, list }];
    return Object.entries(list).map(([page, list]) => ({ ...rule, pages: [page], list }));
  });
}

/** The rule for a page of the site, by the path of its address. */
export const ruleForPath = (rules: readonly EntryRule[], path: string): EntryRule | null =>
  rules.find(({ pages }) => pages?.some((page) => fitsPath(page, path)) ?? true) ?? null;

/** The rule for a kind of entry, which may be for something beside the list. */
export const ruleForKind = (rule: EntryRule | null, kind: string): EntryRule | null =>
  rule && ([rule, ...rule.beside].find((one) => one.kind === kind) ?? null);

const unknownKind = (kind: string): string =>
  `unknown kind "${kind}", known are ${Object.keys(ENTRY_KINDS).join(', ')}`;

/** What is wrong with places that need something else of the same entry. */
function placeProblems(at: string, { id, fields }: Pick<z.infer<typeof Find>, 'id' | 'fields'>) {
  const looksOf = (places: Places | undefined) =>
    placesOf(places).flatMap((place) => (typeof place === 'string' ? [] : [place]));
  const isPlain = (name: string) =>
    Object.hasOwn(fields, name) && looksOf(fields[name]).every(({ says }) => says === undefined);
  const said = Object.values(fields)
    .flatMap(looksOf)
    .flatMap(({ says }) => says ?? []);
  return [
    ...(looksOf(id).some(({ from, says }) => from === 'id' || says !== undefined)
      ? [`${at}: the id cannot depend on the id or on a field`]
      : []),
    ...said
      .filter((name) => !isPlain(name))
      .map((name) => `${at}: "says" needs a field "${name}" that has no "says" itself`),
  ];
}

/** What is wrong with what a rule says about something beside its list. */
function besideProblems(at: string, find: z.infer<typeof Find>): string[] {
  return (find.beside ?? []).flatMap(({ kind, id, fields }, index, all) => {
    const here = `${at}.beside.${index}`;
    if (!isEntryKind(kind)) return [`${here}: ${unknownKind(kind)}`];
    const isTwice = [find, ...all.slice(0, index)].some((one) => one.kind === kind);
    return [
      ...(isTwice ? [`${here}: there is a rule for the kind "${kind}" already`] : []),
      ...placeProblems(here, { id, fields }),
      ...Object.keys(fields)
        .filter((name) => fieldType(kind, name) === null)
        .map((name) => `${here}: ${kind === 'answer' ? 'an' : 'a'} ${kind} has no "${name}"`),
    ];
  });
}

/** What is wrong with the rules in ways that the schema cannot say. */
export function entryRuleProblems({ finds }: EntryRules): string[] {
  return finds.flatMap((find, index) => {
    const { kind, pages, list, more, fields, answers, marks = {}, face } = find;
    const at = `entries.finds.${index}`;
    if (!isEntryKind(kind)) {
      return [`${at}: ${unknownKind(kind)}`];
    }
    const unknown = Object.keys(fields).filter((name) => fieldType(kind, name) === null);
    const lists = typeof list === 'string' ? [list] : Object.values(list);
    const wrong = (is: boolean, says: string) => (is ? [`${at}: ${says}`] : []);
    return [
      ...unknown.map((name) => `${at}: a ${kind} has no "${name}"`),
      ...placeProblems(at, find),
      ...besideProblems(at, find),
      ...Object.keys(marks)
        .filter((mark) => !MARKS.some((known) => known === mark))
        .map((mark) => `${at}: unknown mark "${mark}", known are ${MARKS.join(', ')}`),
      ...wrong(
        more !== undefined && lists.every((one) => one === 'part'),
        '"more" is not for a list that only shows a part',
      ),
      ...wrong(
        lists.includes('latest') && !Object.hasOwn(fields, 'at'),
        'without "at", nobody can see that the latest is first',
      ),
      ...wrong(
        pages !== undefined && typeof list !== 'string',
        'say the pages in "pages" or in "list", not in both',
      ),
      ...wrong(
        ['to', 'parent'].some((name) => Object.hasOwn(fields, name)),
        'what an entry answers goes into "answers", not into its fields',
      ),
      ...wrong(
        answers !== undefined && fieldType(kind, 'parent') === null,
        `a ${kind} answers nothing`,
      ),
      ...wrong(
        answers !== undefined && Object.keys(answers).length === 0,
        '"answers" says nothing',
      ),
      ...wrong(
        face !== undefined && !Object.hasOwn(fields, 'author'),
        'without "author", nobody can tell whose "face" it is',
      ),
    ];
  });
}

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
    /** Where to look: in the item, in the element after it, or anywhere on the page. */
    from: z.enum(['item', 'next', 'page']).optional(),
    /** Look in the closest element around the item that fits this. */
    around: Selector.optional(),
    /** Without it, the element looked in is the one that is meant. */
    at: Selector.optional(),
    /** Leave out what fits this, such as a badge in a title. */
    without: Selector.optional(),
    /** Take this attribute, and not the text. */
    attribute: z
      .string()
      .max(50)
      .regex(/^[a-z][a-z0-9-]*$/)
      .optional(),
    /** The value begins with this, such as `@`, which is left out. */
    starts: z.string().min(1).max(50).optional(),
    /** The value is an address. Take the part of its path that has a name. */
    path: Path.optional(),
    /** The value is an address. Take what it says after this name, as in `item?id=1`. */
    parameter: z
      .string()
      .max(50)
      .regex(/^[\w-]+$/)
      .optional(),
    /** The value is a number that begins with a time: 22 bits below it, since this moment. */
    snowflake: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    /** The value is a time without its zone. This is what the site means, such as `Z`. */
    zone: z
      .string()
      .regex(/^(?:Z|[+-]\d{2}:\d{2})$/)
      .optional(),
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
 * notebook, if they want that.
 */
const MARKS = ['liked'] as const;
export type Mark = (typeof MARKS)[number];

const Find = z.strictObject({
  kind: z.string().min(1).max(40),
  /** The pages this is for. All of the site when missing. */
  pages: z.array(Path).min(1).max(50).optional(),
  /** One word, or one for each path, of which the first that fits counts. Then `pages` says nothing more. */
  list: z.union([ListKind, z.record(Path, ListKind)]),
  /** Something on the page that says that what is missing may only be elsewhere, such as a next page. */
  more: Selector.optional(),
  /** Each element that is an entry. */
  item: Selector,
  /** What tells it from all others of its kind on the site, for ever. */
  id: PlacesSchema,
  fields: z.record(z.string().min(1).max(40), PlacesSchema),
  answers: AnswersSchema.optional(),
  /** Something in an entry that is only there once the person who is signed in did this to it. */
  marks: z.record(z.string().min(1).max(40), Selector).optional(),
  /** The pictures and films that belong to what an entry says, and not to who wrote it. */
  pictures: Selector.optional(),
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
  readonly answers: AnswerRule | null;
  readonly marks: Readonly<Partial<Record<Mark, string>>>;
  readonly pictures: string | null;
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

/** The rules that this Gloren can follow. It leaves out a kind and a field that it does not know. */
export function entryRulesOf(site: string, { finds }: EntryRules): EntryRule[] {
  return finds.flatMap((find): EntryRule[] => {
    const { kind, pages, list, more, id, fields, item, answers, marks = {}, pictures } = find;
    if (!isEntryKind(kind)) return [];
    const known = Object.entries(fields).filter(([name]) => fieldType(kind, name) !== null);
    const rule = {
      site,
      kind,
      more: more ?? null,
      item,
      id: placesOf(id),
      fields: Object.fromEntries(known.map(([name, places]) => [name, placesOf(places)])),
      answers: answers && fieldType(kind, 'parent') !== null ? answerRuleOf(answers) : null,
      marks: Object.fromEntries(
        MARKS.flatMap((mark) => (marks[mark] ? [[mark, marks[mark]] as const] : [])),
      ),
      pictures: pictures ?? null,
    };
    if (typeof list === 'string') return [{ ...rule, pages: pages ?? null, list }];
    return Object.entries(list).map(([page, list]) => ({ ...rule, pages: [page], list }));
  });
}

/** The rule for a page of the site, by the path of its address. */
export const ruleForPath = (rules: readonly EntryRule[], path: string): EntryRule | null =>
  rules.find(({ pages }) => pages?.some((page) => fitsPath(page, path)) ?? true) ?? null;

/** What is wrong with the rules in ways that the schema cannot say. */
export function entryRuleProblems({ finds }: EntryRules): string[] {
  return finds.flatMap(({ kind, pages, list, more, fields, answers, marks = {} }, index) => {
    const at = `entries.finds.${index}`;
    if (!isEntryKind(kind)) {
      return [`${at}: unknown kind "${kind}", known are ${Object.keys(ENTRY_KINDS).join(', ')}`];
    }
    const unknown = Object.keys(fields).filter((name) => fieldType(kind, name) === null);
    const lists = typeof list === 'string' ? [list] : Object.values(list);
    const wrong = (is: boolean, says: string) => (is ? [`${at}: ${says}`] : []);
    return [
      ...unknown.map((name) => `${at}: a ${kind} has no "${name}"`),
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
    ];
  });
}

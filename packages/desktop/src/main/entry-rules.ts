import { createHash } from 'node:crypto';
import {
  type Account,
  type AccountRule,
  type Answered,
  type EntryFields,
  type EntryKind,
  type EntryRule,
  type FieldType,
  MARKS,
  type Mark,
  fieldType,
  isEntryKind,
  isWebUrl,
  postWords,
  ruleForKind,
  saysSomething,
} from '@bendyline/gloren';
import { z } from 'zod';
import type { PictureName } from '../page/dom.ts';
import { languageCode } from './language.ts';

export interface Entry {
  readonly id: string;
  readonly fields: EntryFields;
}

/** An entry that goes into the notebook. */
export interface PickedEntry extends Entry {
  readonly pictures: readonly (PictureName & { readonly alt: string })[];
  /** The picture of whoever wrote it, if the page shows one. */
  readonly face: PictureName | null;
}

/** Entries of one kind. */
export interface EntryList {
  readonly kind: EntryKind;
  readonly entries: readonly Entry[];
}

/** What a rule found on a page, checked. */
export interface FoundEntries extends EntryList {
  readonly site: string;
  /** Tells whether the same rule found what this is compared with. */
  readonly rule: string;
  /** Whether what is not here is gone. */
  readonly complete: boolean;
  /** Whether the latest is first, so that what is missing between two others is gone. */
  readonly latest: boolean;
  /** What else is on the page. It is kept, and never compared. */
  readonly beside: readonly EntryList[];
}

const DAY = 86_400_000;

/** A time that says what zone it is in, a day, or the seconds or milliseconds since 1970. */
function timeOf(text: string, now: number): number | null {
  const seconds = /^(\d{10})(\d{3})?$/.exec(text);
  const exact = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}\S*(?:Z|[+-]\d{2}:?\d{2}))?$/i.test(text);
  const at = seconds
    ? Number(seconds[1]) * 1000 + Number(seconds[2] ?? 0)
    : exact
      ? Date.parse(text)
      : Number.NaN;
  return at > 0 && at <= now + DAY ? at : null;
}

const SIZES: Readonly<Record<string, number>> = { k: 1e3, m: 1e6, b: 1e9 };

/** The first number in a text, such as `1,234 points`, `1.2K` or `21 Likes. Like`. */
function countOf(text: string): number | null {
  const whole = /^\D*(\d{1,3}(?:[.,\u00a0\u202f']\d{3})+)(?!\s?[kmb\d])/i.exec(text)?.[1];
  if (whole) return Number(whole.replace(/\D/g, ''));
  const [, number = '', size = ''] =
    /(\d{1,15}(?:[.,]\d{1,3})?)(?:\s?([kmb])\b)?/i.exec(text) ?? [];
  if (!number) return null;
  // Without a size, a dot only ends the sentence.
  if (!size) return Number.parseInt(number, 10);
  return Math.round(Number(number.replace(',', '.')) * (SIZES[size.toLowerCase()] ?? 1));
}

function typedValue(type: FieldType, value: string, now: number): string | number | null {
  const text = value.replace(/[^\P{C}\n]+/gu, ' ').trim();
  switch (type) {
    case 'text':
      return text || null;
    case 'label':
      return text.replace(/\s+/g, ' ') || null;
    case 'url':
      return isWebUrl(text) && text.length <= 2_048 ? text : null;
    case 'time':
      return timeOf(text, now);
    case 'count':
      return countOf(text);
    case 'language':
      return languageCode(text);
  }
}

const EntrySchema = z.object({
  // It can be an address, as that of a search result.
  id: z.string().min(1).max(2_048),
  fields: z.record(z.string(), z.string().max(4_000)),
});
const PictureSchema = z.object({ url: z.string(), savedAs: z.string() });
const PickedSchema = z.object({
  id: z.string().min(1).max(200),
  fields: z.record(z.string(), z.string().max(40_000)),
  pictures: z.array(PictureSchema.extend({ alt: z.string().max(2_000) })).max(20),
  face: PictureSchema.nullable(),
});
const MarksSchema = z.object({
  liked: z.array(z.unknown()).max(100),
  unliked: z.array(z.string().min(1).max(200)).max(1_000),
});
const FoundSchema = z.object({
  items: z.number(),
  nameless: z.number(),
  more: z.boolean(),
  entries: z.array(z.unknown()).max(1_000),
  beside: z.array(z.object({ kind: z.string(), entries: z.array(z.unknown()).max(1_000) })).max(4),
});
const GatheredSchema = z
  .array(
    z.object({
      url: z.string().max(32_768),
      kind: z.string(),
      entries: z.array(z.unknown()).max(20_000),
    }),
  )
  .max(10);

const hashes = new WeakMap<EntryRule, string>();
function hashOf(rule: EntryRule): string {
  const known = hashes.get(rule);
  if (known) return known;
  // What only goes into the notebook is not a part of what is found, and what is beside it not compared.
  const { marks: _marks, pictures: _pictures, face: _face, ...found } = rule;
  const { profile: _profile, byName: _byName, beside: _beside, ...finds } = found;
  const hash = createHash('sha256').update(JSON.stringify(finds)).digest('hex').slice(0, 12);
  hashes.set(rule, hash);
  return hash;
}

/** Null when they say nothing, and the entry is only a number. */
function fieldsOf(kind: EntryKind, read: Record<string, string>, now: number): EntryFields | null {
  const values = Object.entries(read).flatMap(([name, text]) => {
    const type = fieldType(kind, name);
    const value = type && typedValue(type, text, now);
    return value === null ? [] : [[name, value] as const];
  });
  const fields = Object.fromEntries(values);
  return saysSomething(kind, fields) ? fields : null;
}

const isUsable = (url: string): boolean => isWebUrl(url) && url.length <= 2_048;

/** Null when it is not an entry, or says nothing. */
export function pickedEntry(read: unknown, rule: EntryRule, now = Date.now()): PickedEntry | null {
  const parsed = PickedSchema.safeParse(read);
  const fields = parsed.success ? fieldsOf(rule.kind, parsed.data.fields, now) : null;
  if (!parsed.data || !fields) return null;
  const { id, pictures, face } = parsed.data;
  return {
    id,
    fields,
    pictures: pictures.filter(({ url }) => isUsable(url)),
    face: face && isUsable(face.url) ? face : null,
  };
}

/** What the person did to entries, as a page tells it. */
export interface FoundMarks {
  readonly liked: readonly PickedEntry[];
  /** Ids of entries that they liked before. */
  readonly unliked: readonly string[];
}

export function foundMarks(read: unknown, rule: EntryRule, now = Date.now()): FoundMarks {
  const parsed = MarksSchema.safeParse(read);
  if (!parsed.success) return { liked: [], unliked: [] };
  const { liked, unliked } = parsed.data;
  return { liked: liked.flatMap((one) => pickedEntry(one, rule, now) ?? []), unliked };
}

const checkedList = (kind: EntryKind, entries: readonly unknown[], now: number): Entry[] =>
  entries.flatMap((one): Entry[] => {
    const parsed = EntrySchema.safeParse(one);
    const fields = parsed.success ? fieldsOf(kind, parsed.data.fields, now) : null;
    return parsed.data && fields ? [{ id: parsed.data.id, fields }] : [];
  });

function checked(
  entries: readonly unknown[],
  rule: EntryRule,
  /** Without what the page left out. */
  whole: boolean,
  now: number,
): FoundEntries {
  const { site, kind } = rule;
  return {
    site,
    kind,
    rule: hashOf(rule),
    complete: whole && rule.list === 'complete',
    latest: whole && rule.list === 'latest',
    entries: checkedList(kind, entries, now),
    beside: [],
  };
}

/** Null when it found nothing, or cannot tell most of it apart: then the site has changed. */
export function foundEntries(
  read: unknown,
  rule: EntryRule | null,
  now = Date.now(),
): FoundEntries | null {
  const parsed = FoundSchema.safeParse(read);
  if (!rule || !parsed.success) return null;
  const { items, nameless, more, entries, beside } = parsed.data;
  if (nameless * 2 > items) return null;
  const found = checked(entries, rule, !more, now);
  if (found.entries.length === 0) return null;
  return {
    ...found,
    beside: beside.flatMap(({ kind, entries }): EntryList[] => {
      const list = isEntryKind(kind) ? checkedList(kind, entries, now) : [];
      return isEntryKind(kind) && list.length > 0 ? [{ kind, entries: list }] : [];
    }),
  };
}

const NearbySchema = z.object({
  entries: z.unknown(),
  near: z
    .array(z.object({ id: z.string().min(1).max(200), marks: z.array(z.string()).max(10) }))
    .max(1_000),
  account: z.unknown(),
});

/** A post that the person sees, or will soon. */
export interface NearbyPost extends Entry {
  readonly marks: readonly Mark[];
  /** What it answers, as far as the page shows that. */
  readonly answers: Answered | null;
}

export const marksFrom = (read: unknown): Mark[] =>
  Array.isArray(read) ? MARKS.filter((mark) => read.includes(mark)) : [];

/** The posts around what the person sees, from the top down, and who is signed in. */
export function foundNearby(
  read: unknown,
  rules: PageRules,
  now = Date.now(),
): { readonly posts: readonly NearbyPost[]; readonly account: string | null } {
  const parsed = NearbySchema.safeParse(read);
  if (!parsed.success) return { posts: [], account: null };
  const { entries, near, account } = parsed.data;
  const known = new Map(
    foundEntries(entries, rules.entries, now)?.entries.map((entry) => [entry.id, entry]),
  );
  const me = foundAccount(account, rules.account)?.name ?? null;
  const answersOf = ({ fields }: Entry): Answered | null => {
    const above = known.get(String(fields.parent ?? ''))?.fields;
    const author = fields.to ?? above?.author;
    const words = above ? postWords(above) : null;
    if (author === undefined && words === null) return null;
    return {
      author: author === undefined ? null : String(author),
      own: me !== null && String(author ?? '').toLowerCase() === me.toLowerCase(),
      words,
    };
  };
  return {
    posts: near.flatMap(({ id, marks }) => {
      const entry = known.get(id);
      return entry ? [{ ...entry, marks: marksFrom(marks), answers: answersOf(entry) }] : [];
    }),
    account: me,
  };
}

/** What was gathered, page by page and kind by kind. */
export function gatheredEntries(
  read: unknown,
  rule: EntryRule,
  now = Date.now(),
): { readonly url: string; readonly found: FoundEntries }[] {
  const parsed = GatheredSchema.safeParse(read);
  if (!parsed.success) return [];
  return parsed.data.flatMap(({ url, kind, entries }) => {
    const its = ruleForKind(rule, kind);
    const found = its && checked(entries, its, false, now);
    return found && found.entries.length > 0 ? [{ url, found }] : [];
  });
}

/** Who is signed in. Null when nobody is, or when it cannot be a name as in an address. */
export function foundAccount(
  read: unknown,
  rule: AccountRule | null,
): Omit<Account, 'seenAt'> | null {
  const name = typeof read === 'string' ? read.trim() : '';
  return rule && /^[^\s\p{C}/]{1,100}$/u.test(name) ? { site: rule.site, name } : null;
}

/** What to look for on a page. */
export interface PageRules {
  readonly entries: EntryRule | null;
  readonly account: AccountRule | null;
}

/** The rules for the page at an address. */
export type RulesFor = (url: string) => PageRules;

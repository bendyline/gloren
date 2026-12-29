import {
  type EntryKind,
  type FieldChange,
  fieldType,
  isEntryKind,
  originOf,
  postWords,
} from '@bendyline/gloren';
import { z } from 'zod';
import type { Entry, EntryList, FoundEntries } from './entry-rules.ts';
import { type Changes, changesOf } from './page-changes.ts';

// The file with the entries of a version

/** Each entry on a line of its own, and times as people write them. */
export function entriesFile({ entries, beside, ...about }: FoundEntries): string {
  const start = JSON.stringify(about, null, 2).replace(/\n\}$/, '');
  const others = beside.map(
    (list) => `{ "kind": ${JSON.stringify(list.kind)}, "entries": ${linesOf(list)} }`,
  );
  const more = others.length > 0 ? `,\n  "beside": [${others.join(', ')}]` : '';
  return `${start},\n  "entries": ${linesOf({ kind: about.kind, entries })}${more}\n}\n`;
}

function linesOf({ kind, entries }: EntryList): string {
  const lines = entries.map(({ id, fields }) => {
    const values = Object.entries(fields).map(([name, value]) => [
      name,
      fieldType(kind, name) === 'time' ? new Date(value).toISOString() : value,
    ]);
    return `    ${JSON.stringify({ id, ...Object.fromEntries(values) })}`;
  });
  return `[\n${lines.join(',\n')}\n  ]`;
}

const ListSchema = z.object({
  kind: z.string(),
  entries: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
});
const FileSchema = ListSchema.extend({
  site: z.string(),
  rule: z.string(),
  complete: z.boolean(),
  latest: z.boolean().default(false),
  beside: z.array(ListSchema).default([]),
});

/** The entries again, from the file. Null when it is damaged. */
export function entriesIn(file: string): FoundEntries | null {
  let content: unknown;
  try {
    content = JSON.parse(file);
  } catch {
    return null;
  }
  const parsed = FileSchema.safeParse(content);
  const list = parsed.success ? listIn(parsed.data) : null;
  if (!parsed.data || !list) return null;
  return {
    ...parsed.data,
    ...list,
    beside: parsed.data.beside.flatMap((one) => listIn(one) ?? []),
  };
}

function listIn({ kind, entries }: z.infer<typeof ListSchema>): EntryList | null {
  if (!isEntryKind(kind)) return null;
  return {
    kind,
    entries: entries.map(({ id, ...fields }) => ({
      id: String(id),
      fields: Object.fromEntries(
        Object.entries(fields).map(([name, value]) => [
          name,
          fieldType(kind, name) === 'time' ? Date.parse(String(value)) : value,
        ]),
      ),
    })),
  };
}

// What is new

const LONGEST_PART = 200;
/** What an entry said before is kept with the change. */
const LONGEST_SAID = 500;
const short = (value: string | number | undefined): string => {
  const line = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > LONGEST_PART ? `${line.slice(0, LONGEST_PART)}…` : line;
};

/** An entry as a line of Markdown. Links to its own site leave out the site, as in the text of a page. */
export function entryLine(kind: EntryKind, { id, fields }: Entry, address: string): string {
  const linked = (words: string) => {
    const { url } = fields;
    if (typeof url !== 'string' || words.includes('](')) return words;
    const near = `${originOf(address)}/`;
    const target = url.startsWith(near) ? url.slice(near.length - 1) : url;
    return `[${words}](${target.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
  };
  switch (kind) {
    case 'post': {
      const text = short(postWords(fields) ?? '(no text)');
      const to = fields.to ? ` to @${short(fields.to)}` : '';
      return `${linked(fields.author ? `@${short(fields.author)}` : id)}${to}: ${text}`;
    }
    case 'job':
      return [linked(short(fields.title) || id), short(fields.place)].filter(Boolean).join(', ');
    case 'link':
    case 'result':
      return linked(short(fields.title) || id);
    case 'answer':
      return `${linked(short(fields.title) || id)}: ${short(fields.text)}`;
  }
}

const cut = (value: string | number): string | number =>
  typeof value === 'string' && value.length > LONGEST_SAID
    ? `${value.slice(0, LONGEST_SAID)}…`
    : value;

/** The fields that say something else now, where both say something. */
function changedFields(kind: EntryKind, before: Entry, now: Entry): FieldChange[] {
  return Object.entries(now.fields).flatMap(([name, value]) => {
    const type = fieldType(kind, name);
    const was = before.fields[name];
    if ((type !== 'text' && type !== 'time') || was === undefined || was === value) return [];
    return [{ name, was: cut(was), now: cut(value) }];
  });
}

function fieldLine(kind: EntryKind, { name, was, now }: FieldChange): string {
  const said = (one: string | number) =>
    fieldType(kind, name) === 'time' ? new Date(one).toISOString() : `“${short(one)}”`;
  return `${name} was ${said(was)}, now ${said(now)}`;
}

/**
 * What is gone from a list that has the latest first. New ones only come at its top, so two
 * neighbors of today had nothing between them that could still be further down.
 */
function goneBetween(before: readonly Entry[], now: readonly Entry[]): Entry[] {
  const places = new Map(before.map(({ id }, index) => [id, index]));
  const here = new Set(now.map(({ id }) => id));
  return now.flatMap(({ id }, index) => {
    const start = places.get(id);
    const end = places.get(now[index + 1]?.id ?? '');
    if (start === undefined || end === undefined) return [];
    const between = before.slice(start + 1, end);
    // A conversation has its oldest first, and a site folds and moves it as it grows.
    const next = Number(before[end]?.fields.at);
    const isSure = between.every((entry) => !here.has(entry.id) && Number(entry.fields.at) >= next);
    return isSure ? between : [];
  });
}

/**
 * Compare entries by what they are, and not by how the page writes them. `isKnown`
 * says whether one was on this page before, for lists that only show a part. Null
 * when the two cannot be compared.
 */
export function entryChanges(
  before: FoundEntries,
  now: FoundEntries,
  isKnown: (id: string) => boolean,
  address: string,
): Changes | null {
  if (before.site !== now.site || before.kind !== now.kind) return null;
  const { kind } = now;
  const old = new Map(before.entries.map((entry) => [entry.id, entry]));
  const here = new Set(now.entries.map(({ id }) => id));
  const sameRule = before.rule === now.rule;
  // Another rule may tell entries apart in another way. Then all of them would be new.
  if (!sameRule && now.complete && !now.entries.some(({ id }) => old.has(id))) return null;

  const whole = before.complete && now.complete;
  const line = (entry: Entry) => entryLine(kind, entry, address);
  const added = now.entries.filter(({ id }) => !old.has(id) && (whole || !isKnown(id)));
  const removed = now.complete
    ? before.entries.filter(({ id }) => !here.has(id))
    : before.latest && now.latest
      ? goneBetween(before.entries, now.entries)
      : [];
  const changed = now.entries.flatMap((entry) => {
    const was = old.get(entry.id);
    const fields = was && sameRule ? changedFields(kind, was, entry) : [];
    return fields.length > 0 ? [{ entry, fields }] : [];
  });
  return changesOf(
    kind,
    added.map(line),
    removed.map(line),
    changed.map(
      ({ entry, fields }) =>
        `${line(entry)}: ${fields.map((field) => fieldLine(kind, field)).join('; ')}`,
    ),
    {
      site: now.site,
      added: added.map(({ id }) => id),
      removed: removed.map(({ id }) => id),
      changed: changed.map(({ entry: { id }, fields }) => ({ id, fields })),
    },
  );
}

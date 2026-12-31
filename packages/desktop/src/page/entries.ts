import {
  type EntryKind,
  type EntryRule,
  type Place,
  pageAddress,
  profileAt,
  takeFrom,
} from '@bendyline/gloren';
import { type Answer, type Memory, findAnswers, newMemory } from './answers.ts';
import { type PictureName, childrenOf, isShown, nameOf } from './dom.ts';
import { numberIn, textIn } from './packed.ts';

const MOST_ENTRIES = 1_000;
const LONGEST_VALUE = 4_000;
/** For the notebook, which keeps all of what a post says. */
const LONGEST_PICKED = 40_000;
const MOST_PICTURES = 20;
/** A page should not feel that it is read. */
const LONGEST_MS = 500;
const GATHER_MS = 400;
/** When nobody asks any more for what was gathered, it ends. */
const FORGOTTEN_MS = 30_000;

/** An entry as the page has it. What its texts mean is decided in the main process. */
export interface EntryRead {
  readonly id: string;
  readonly fields: Readonly<Record<string, string>>;
}

/** Entries of one kind. */
export interface ListRead {
  readonly kind: EntryKind;
  readonly entries: readonly EntryRead[];
}

export interface EntriesRead extends ListRead {
  readonly url: string;
  /** How many elements the rule took for entries, and how many of them have no id. */
  readonly items: number;
  readonly nameless: number;
  /** Whether there are more on other pages, or more than could be read. */
  readonly more: boolean;
  /** What else the rule finds on the page. */
  readonly beside: readonly ListRead[];
}

/** Follow a rule on the page as it is now. */
export const readEntries = (rule: EntryRule): EntriesRead => ({
  ...readList(rule, memoryOf(rule)),
  beside: rule.beside.map((one) => {
    const { kind, entries } = readList(one, newMemory());
    return { kind, entries };
  }),
});

function readList(rule: EntryRule, memory: Memory): Omit<EntriesRead, 'beside'> {
  const until = performance.now() + LONGEST_MS;
  const entries = new Map<string, EntryRead>();
  const found = all(document, rule.item);
  const answers = answersOf(rule, found, memory);
  let more = rule.more !== null && all(document, rule.more).length > 0;
  let items = 0;
  let nameless = 0;
  for (const item of found) {
    if (!isShown(item)) continue;
    if (entries.size >= MOST_ENTRIES || performance.now() > until) {
      more = true;
      break;
    }
    items += 1;
    const id = idOf(rule, item);
    if (!id) nameless += 1;
    // The same job can be in the lists of two teams.
    if (!id || entries.has(id)) continue;
    const fields: Record<string, string> = {};
    for (const [name, places] of Object.entries(rule.fields)) {
      const value = firstValue(places, item, rule.item, { id, fields: rule.fields });
      if (value) fields[name] = value;
    }
    const { id: parent, to } = answers.get(item) ?? {};
    if (to) fields.to = to;
    if (parent) fields.parent = parent;
    entries.set(id, { id, fields });
  }
  const { href: url } = location;
  return { url, kind: rule.kind, items, nameless, more, entries: [...entries.values()] };
}

/** What tells an entry from others. An address does so without what only says how one came to it. */
function idOf({ id: places, item: items }: EntryRule, item: Element): string | null {
  const id = firstValue(places, item, items);
  return id && (pageAddress(id) ?? id);
}

/** A picture of an entry, or of a film in it. */
export interface PictureRead extends PictureName {
  readonly alt: string;
}

export interface PickedEntry extends EntryRead {
  readonly pictures: readonly PictureRead[];
  /** Of whoever wrote it. */
  readonly face: PictureName | null;
}

/** Some entries, with their whole text and their pictures. */
export function pickEntries(rule: EntryRule, ids: ReadonlySet<string>): PickedEntry[] {
  return readEntries(rule)
    .entries.filter(({ id }) => ids.has(id))
    .map((entry) => {
      const item = elementOf(rule, entry.id);
      const { text: places } = rule.fields;
      const known = { id: entry.id, fields: rule.fields, longest: LONGEST_PICKED };
      const text = item && places && firstValue(places, item, rule.item, known);
      return {
        ...entry,
        fields: text ? { ...entry.fields, text } : entry.fields,
        pictures: item && rule.pictures ? picturesIn(item, rule.pictures, rule.item) : [],
        face: item && faceIn(item, rule, entry.fields.author),
      };
    });
}

/** The entry that this page is about, if it is about a single one. */
export function pickPageEntry(rule: EntryRule): PickedEntry | null {
  const id = rule.answers?.page ? readPlace(rule.answers.page.id) : null;
  return (id && pickEntries(rule, new Set([id]))[0]) || null;
}

function picturesIn(item: Element, pictures: string, items: string): PictureRead[] {
  const found = new Map<string, PictureRead>();
  for (const element of ownIn(item, pictures, items)) {
    if (found.size >= MOST_PICTURES) break;
    if (element instanceof HTMLImageElement) {
      const name = nameOf(element);
      if (name.url) found.set(name.url, { ...name, alt: element.alt.slice(0, 2_000) });
    } else if (element instanceof HTMLVideoElement && element.poster) {
      const { poster: url, ariaLabel } = element;
      found.set(url, { url, savedAs: url, alt: (ariaLabel ?? '').slice(0, 2_000) });
    }
  }
  return [...found.values()];
}

function faceIn(
  item: Element,
  { face, profile, item: items }: EntryRule,
  author: string | undefined,
): PictureName | null {
  if (!face || !author) return null;
  const theirs = profile && new URL(profileAt(profile, author));
  const found = ownIn(item, face, items).find((element): element is HTMLImageElement => {
    // Next to them, an entry can show others, such as who shared it. The site can have several hosts.
    const link = element.closest('a');
    const isTheirs =
      !link || !theirs || link.pathname + link.search === theirs.pathname + theirs.search;
    return element instanceof HTMLImageElement && isTheirs;
  });
  return found ? nameOf(found) : null;
}

/** What fits in an entry, but not in another one that is in it. */
export const ownIn = (item: Element, selector: string, items: string): Element[] =>
  all(item, selector).filter((element) => element.closest(items) === item);

/** All entries on the page, each with its id. */
export const itemsOf = (rule: EntryRule): [id: string, item: Element][] =>
  all(document, rule.item).flatMap((item) => {
    const id = idOf(rule, item);
    return id ? [[id, item] as [string, Element]] : [];
  });

/** What each entry answers, if the rule says how to tell. */
function answersOf(
  rule: EntryRule,
  items: readonly Element[],
  memory: Memory,
): ReadonlyMap<Element, Answer> {
  const { answers, fields, item: selector } = rule;
  if (!answers) return new Map();
  const value = (places: readonly Place[], item: Element | null) =>
    item ? firstValue(places, item, selector, { id: idOf(rule, item), fields }) : readPlace(places);
  return findAnswers(
    {
      rule: answers,
      items,
      value,
      idOf: (item) => idOf(rule, item),
      authorOf: (item) => value(fields.author ?? [], item),
      outerOf: (item) => item.parentElement?.closest(selector) ?? null,
      find: (wanted, item) =>
        all(item ?? document, wanted).filter((one) => !item || one.closest(selector) === item),
    },
    memory,
  );
}

/** Where an entry is on the page. A page can have it twice, and show only one of them. */
export function elementOf(rule: EntryRule, id: string): Element | null {
  const items = itemsOf(rule).flatMap(([known, item]) => (known === id ? [item] : []));
  return items.find(isShown) ?? items[0] ?? null;
}

/** The first of some places that has something, on the whole page. */
export const readPlace = (places: readonly Place[]): string | null =>
  firstValue(places, document.documentElement, null);

/** A selector that this Chromium does not know finds nothing. */
export function all(root: ParentNode, selector: string): Element[] {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

/** What a place can ask for besides the page. */
interface Known {
  readonly id?: string | null;
  /** Where the fields of the entry are. */
  readonly fields?: EntryRule['fields'];
  readonly longest?: number;
}

/** `items` is what all entries fit. Null when `item` is not one of them. */
function firstValue(
  places: readonly Place[],
  item: Element,
  items: string | null,
  known: Known = {},
): string | null {
  const { longest = LONGEST_VALUE } = known;
  for (const place of places) {
    const value = valueAt(typeof place === 'string' ? { at: place } : place, item, items, known);
    if (value) return value.slice(0, longest);
  }
  return null;
}

type Look = Exclude<Place, string>;

const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

function valueAt(place: Look, item: Element, items: string | null, known: Known): string | null {
  const { from = 'item', around, at, says } = place;
  const { id = null, fields = {}, longest = LONGEST_VALUE } = known;
  if (from === 'address') return taken(location.href, place);
  if (from === 'id') return taken(id, place);
  let root: Element | Document | null =
    from === 'page' ? document : from === 'next' ? item.nextElementSibling : item;
  if (around) root = item.closest(around);
  if (!root) return null;
  // An entry can have another one in it, whose values are not its own.
  const isOwn = (element: Element) =>
    root !== item || items === null || element.closest(items) === item;
  let found = at ? all(root, at).filter(isOwn) : root instanceof Element ? [root] : [];
  if (says !== undefined) {
    // Without what that field may need itself, so that this ends.
    const said = inOneLine(firstValue(fields[says] ?? [], item, items, { id }) ?? '');
    // Some sites write a name twice, for the eye and for a screen reader. Here, both tell the element.
    const isSaid = (one: Element) =>
      [one.textContent ?? '', textOf(one, undefined, LONGEST_VALUE)].some((text) =>
        inOneLine(text).includes(said),
      );
    found = said ? found.filter(isSaid) : [];
  }
  // Only where a value has to look a certain way, one that does not is passed over.
  const { starts, until, path, parameter, base64, protobuf } = place;
  const isChoosy = [starts, until, path, parameter, base64, protobuf].some(
    (one) => one !== undefined,
  );
  for (const element of isChoosy ? found : found.slice(0, 1)) {
    const value = valueIn(element, place, longest);
    if (value) return value;
  }
  return null;
}

function valueIn(element: Element, place: Look, longest: number): string | null {
  const { attribute, without } = place;
  const value = attribute ? element.getAttribute(attribute) : textOf(element, without, longest);
  const isAddress = attribute === 'href' || attribute === 'src';
  return taken(value && isAddress ? absolute(value) : value, place);
}

/** The part of a value that is meant. */
function taken(
  found: string | null,
  { starts, until, path, parameter, base64, protobuf, snowflake, zone, prepend = '' }: Look,
): string | null {
  let value = found;
  if (value && starts) value = value.startsWith(starts) ? value.slice(starts.length) : null;
  if (value && until) value = value.includes(until) ? (value.split(until, 1)[0] ?? null) : null;
  if (value && (path || parameter)) {
    const url = absolute(value);
    if (!url) return null;
    const { pathname, searchParams } = new URL(url);
    value = path ? takeFrom(path, pathname) : searchParams.get(parameter ?? '');
  }
  if (value && base64 !== undefined) value = textIn(value, base64);
  if (value && protobuf) value = numberIn(value, protobuf);
  if (value && snowflake !== undefined) return timeIn(value, snowflake);
  // It ends with the minutes or seconds.
  if (value && zone && /\d:\d{2}(?:\.\d+)?$/.test(value)) value += zone;
  return value && prepend + value;
}

const absolute = (url: string): string | null =>
  URL.canParse(url, document.baseURI) ? new URL(url, document.baseURI).href : null;

/** The time that a number such as the one of a post begins with. */
function timeIn(value: string, since: number): string | null {
  if (!/^\d{10,20}$/.test(value)) return null;
  const at = new Date(Number(BigInt(value) >> 22n) + since);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

const SKIPPED = /^(?:script|style|template|noscript|svg|input|textarea|select)$/i;

/** What a visitor reads there, with its lines, and with the pictures that stand for a letter. */
function textOf(element: Element, without: string | undefined, longest: number): string {
  const left = new Set(without ? all(element, without) : []);
  let text = '';
  const add = (parent: Element) => {
    const style = getComputedStyle(parent);
    const isBlock = !/^(?:inline|contents)/.test(style.display);
    if (isBlock) text += '\n';
    for (const child of childrenOf(parent)) {
      if (text.length > longest) return;
      if (child instanceof Text) {
        const keepsLines = /^(?:pre|break)/.test(style.whiteSpace);
        text += keepsLines ? child.data : child.data.replace(/\s+/g, ' ');
      } else if (child instanceof Element && !left.has(child) && !SKIPPED.test(child.tagName)) {
        if (child.getAttribute('aria-hidden') === 'true' || !isShown(child)) continue;
        if (child instanceof HTMLImageElement) text += child.alt;
        else if (child instanceof HTMLBRElement) text += '\n';
        else add(child);
      }
    }
    if (isBlock) text += '\n';
  };
  add(element);
  return text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Lists that forget what was scrolled away

interface Gathering {
  readonly rule: string;
  readonly url: string;
  readonly observer: MutationObserver;
  /** What was found since somebody asked last, by its kind and its id. */
  readonly found: Map<string, { readonly kind: EntryKind; readonly entry: EntryRead }>;
  /** What was handed over already, as text. */
  readonly given: Map<string, string>;
  readonly memory: Memory;
  askedAt: number;
}

/** This file is handed to the page many times. What has to outlast that is here, where the page cannot see it. */
const world = globalThis as { glorenGathering?: Gathering | undefined };

/** What is known about this page already. */
function memoryOf(rule: EntryRule): Memory {
  const known = world.glorenGathering;
  const isSame = known?.url === location.href && known.rule === JSON.stringify(rule);
  return isSame ? known.memory : newMemory();
}

export interface Gathered extends ListRead {
  readonly url: string;
}

/**
 * All entries that were on the page since the last call. The first call begins
 * it. Some lists take posts out of the page again once they are scrolled away,
 * so looking now and then would miss most of them.
 */
export function gather(rule: EntryRule): Gathered[] {
  const wanted = JSON.stringify(rule);
  const before = world.glorenGathering;
  const goesOn = before?.rule === wanted && before.url === location.href;
  if (!goesOn) {
    before?.observer.disconnect();
    world.glorenGathering = begin(rule, wanted);
  }
  const now = world.glorenGathering;
  if (now) now.askedAt = Date.now();
  // The page before may have left something, just before the person went on.
  return [...(goesOn ? [] : [before]), now].flatMap((one) => {
    if (!one) return [];
    const lists = Map.groupBy(one.found.values(), ({ kind }) => kind);
    one.found.clear();
    return [...lists].map(([kind, found]) => ({
      url: one.url,
      kind,
      entries: found.map(({ entry }) => entry),
    }));
  });
}

function begin(rule: EntryRule, text: string): Gathering {
  const url = location.href;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    timer = undefined;
    // An app goes on to another page without loading one, and what is there now belongs to that.
    if (location.href !== url) return;
    if (Date.now() - gathering.askedAt > FORGOTTEN_MS) {
      gathering.observer.disconnect();
      if (world.glorenGathering === gathering) world.glorenGathering = undefined;
      return;
    }
    for (const one of [rule, ...rule.beside]) {
      for (const entry of readList(one, gathering.memory).entries) {
        const name = `${one.kind} ${entry.id}`;
        const said = JSON.stringify(entry);
        if (gathering.given.get(name) === said) continue;
        gathering.given.set(name, said);
        gathering.found.set(name, { kind: one.kind, entry });
      }
    }
  };
  const observer = new MutationObserver(() => {
    timer ??= setTimeout(look, GATHER_MS);
  });
  const gathering: Gathering = {
    rule: text,
    url,
    observer,
    found: new Map(),
    given: new Map(),
    memory: newMemory(),
    askedAt: Date.now(),
  };
  // An answer is written while one looks. On a mere list, only counters and clocks change like that.
  const characterData = rule.beside.length > 0;
  observer.observe(document, { subtree: true, childList: true, characterData });
  look();
  return gathering;
}

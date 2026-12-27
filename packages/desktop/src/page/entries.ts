import { type EntryRule, type Place, takeFrom } from '@bendyline/gloren';
import { type Answer, type Memory, findAnswers, newMemory } from './answers.ts';
import { childrenOf, isShown } from './dom.ts';

const MOST_ENTRIES = 1_000;
const LONGEST_VALUE = 4_000;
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

export interface EntriesRead {
  readonly url: string;
  /** How many elements the rule took for entries, and how many of them have no id. */
  readonly items: number;
  readonly nameless: number;
  /** Whether there are more on other pages, or more than could be read. */
  readonly more: boolean;
  readonly entries: readonly EntryRead[];
}

/** Follow a rule on the page as it is now. */
export function readEntries(rule: EntryRule, memory = memoryOf(rule)): EntriesRead {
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
    const id = firstValue(rule.id, item, rule.item);
    if (!id) nameless += 1;
    // The same job can be in the lists of two teams.
    if (!id || entries.has(id)) continue;
    const fields: Record<string, string> = {};
    for (const [name, places] of Object.entries(rule.fields)) {
      const value = firstValue(places, item, rule.item);
      if (value) fields[name] = value;
    }
    const { id: parent, to } = answers.get(item) ?? {};
    if (to) fields.to = to;
    if (parent) fields.parent = parent;
    entries.set(id, { id, fields });
  }
  return { url: location.href, items, nameless, more, entries: [...entries.values()] };
}

/** What each entry answers, if the rule says how to tell. */
function answersOf(
  { answers, id, fields, item: selector }: EntryRule,
  items: readonly Element[],
  memory: Memory,
): ReadonlyMap<Element, Answer> {
  if (!answers) return new Map();
  const value = (places: readonly Place[], item: Element | null) =>
    item ? firstValue(places, item, selector) : readPlace(places);
  return findAnswers(
    {
      rule: answers,
      items,
      value,
      idOf: (item) => value(id, item),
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
  const items = all(document, rule.item).filter(
    (item) => firstValue(rule.id, item, rule.item) === id,
  );
  return items.find(isShown) ?? items[0] ?? null;
}

/** The first of some places that has something, on the whole page. */
export const readPlace = (places: readonly Place[]): string | null =>
  firstValue(places, document.documentElement, null);

/** A selector that this Chromium does not know finds nothing. */
function all(root: ParentNode, selector: string): Element[] {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

/** `items` is what all entries fit. Null when `item` is not one of them. */
function firstValue(places: readonly Place[], item: Element, items: string | null): string | null {
  for (const place of places) {
    const value = valueAt(typeof place === 'string' ? { at: place } : place, item, items);
    if (value) return value.slice(0, LONGEST_VALUE);
  }
  return null;
}

type Look = Exclude<Place, string>;

function valueAt(place: Look, item: Element, items: string | null): string | null {
  const { from = 'item', around, at } = place;
  let root: Element | Document | null =
    from === 'page' ? document : from === 'next' ? item.nextElementSibling : item;
  if (around) root = item.closest(around);
  if (!root) return null;
  // An entry can have another one in it, whose values are not its own.
  const isOwn = (element: Element) =>
    root !== item || items === null || element.closest(items) === item;
  const found = at ? all(root, at).filter(isOwn) : root instanceof Element ? [root] : [];
  // Only where a value has to look a certain way, one that does not is passed over.
  const isChoosy = place.starts || place.path || place.parameter;
  for (const element of isChoosy ? found : found.slice(0, 1)) {
    const value = valueIn(element, place);
    if (value) return value;
  }
  return null;
}

function valueIn(
  element: Element,
  { without, attribute, starts, path, parameter, snowflake, zone }: Look,
): string | null {
  let value = attribute ? element.getAttribute(attribute) : textOf(element, without);
  if (value && (attribute === 'href' || attribute === 'src')) value = absolute(value);
  if (value && starts) value = value.startsWith(starts) ? value.slice(starts.length) : null;
  if (value && (path || parameter)) {
    const url = absolute(value);
    if (!url) return null;
    const { pathname, searchParams } = new URL(url);
    value = path ? takeFrom(path, pathname) : searchParams.get(parameter ?? '');
  }
  if (value && snowflake) return timeIn(value, snowflake);
  // It ends with the minutes or seconds.
  return value && zone && /\d:\d{2}(?:\.\d+)?$/.test(value) ? `${value}${zone}` : value;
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
function textOf(element: Element, without: string | undefined): string {
  const left = new Set(without ? all(element, without) : []);
  let text = '';
  const add = (parent: Element) => {
    const style = getComputedStyle(parent);
    const isBlock = !/^(?:inline|contents)/.test(style.display);
    if (isBlock) text += '\n';
    for (const child of childrenOf(parent)) {
      if (text.length > LONGEST_VALUE) return;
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
  /** What was found since somebody asked last. */
  readonly found: Map<string, EntryRead>;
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

export interface Gathered {
  readonly url: string;
  readonly entries: readonly EntryRead[];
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
    if (!one || one.found.size === 0) return [];
    const entries = [...one.found.values()];
    one.found.clear();
    return [{ url: one.url, entries }];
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
    for (const entry of readEntries(rule, gathering.memory).entries) {
      const said = JSON.stringify(entry);
      if (gathering.given.get(entry.id) === said) continue;
      gathering.given.set(entry.id, said);
      gathering.found.set(entry.id, entry);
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
  observer.observe(document, { subtree: true, childList: true });
  look();
  return gathering;
}

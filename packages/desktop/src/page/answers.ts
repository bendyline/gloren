import type { AnswerRule } from '@bendyline/gloren';

/** What an entry answers. Null for what the page does not say. */
export interface Answer {
  readonly id: string | null;
  readonly to: string | null;
}

const NOTHING: Answer = { id: null, to: null };

/** What was found out about the page. A list that forgets what was scrolled away does not say it again. */
export interface Memory {
  /** What the page is about. */
  about: { readonly id: string; readonly to: string | null } | null;
  /** Whether that is one of the entries. Only those after it can answer it then. */
  isListed: boolean;
  /** Whether an entry comes after it, and before what is about something else. */
  readonly isBelow: Map<string, boolean>;
}

export const newMemory = (): Memory => ({ about: null, isListed: false, isBelow: new Map() });

/** What the reader of entries knows about them, in the order of the page. */
export interface Listed {
  readonly rule: AnswerRule;
  /** All of them, also those that nobody sees: an entry can answer one that is folded away. */
  readonly items: readonly Element[];
  idOf(item: Element): string | null;
  authorOf(item: Element): string | null;
  /** The entry around an entry. */
  outerOf(item: Element): Element | null;
  /** What a place of the rule says, for an entry or, without one, for the whole page. */
  value(places: AnswerRule['id'], item: Element | null): string | null;
  /** What fits a selector in an entry, without entries inside it, or on the whole page. */
  find(selector: string, item: Element | null): readonly Element[];
}

/** Whether the second comes after the first on the page. */
const isAfter = (first: Element, second: Element): boolean =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

type Side = 'nextElementSibling' | 'previousElementSibling';

/** The part with an element in it beside the other one, if nothing to read is on the way there. */
function partBeside(element: Element, other: Element, side: Side): Element | null {
  let part = element;
  while (part.parentElement && !part.parentElement.contains(other)) {
    for (let next = part[side]; next; next = next[side]) if (next.textContent?.trim()) return null;
    part = part.parentElement;
  }
  return part;
}

/** Whether nothing stands between two, such as a button that shows what is left out there. */
function areNeighbors(first: Element, second: Element): boolean {
  const end = partBeside(first, second, 'nextElementSibling');
  const start = partBeside(second, first, 'previousElementSibling');
  return end !== null && start !== null && end.nextElementSibling === start;
}

/** What each entry answers. A wrong answer is worse than none, so what is not sure is left out. */
export function findAnswers(list: Listed, memory: Memory): ReadonlyMap<Element, Answer> {
  const { rule, items, idOf } = list;
  const answers = new Map<Element, Answer>();
  const named = new Map(items.map((item) => [idOf(item), item]));
  const isBelow = placesBelow(list, memory);
  const before = depths(list);
  for (const [index, item] of items.entries()) {
    const id = idOf(item);
    const to = list.value(rule.to, item);
    const said = list.value(rule.id, item);
    const answered = said
      ? { id: said, to: to ?? authorOf(named.get(said)) }
      : (answeredBy(index) ?? NOTHING);
    // Where it says whom it answers, that has to be true for what was found.
    const isOther = to && answered.to && to.toLowerCase() !== answered.to.toLowerCase();
    if (isOther || answered.id === id) answers.set(item, { id: null, to });
    else answers.set(item, { id: answered.id, to: to ?? answered.to });
  }
  return answers;

  function authorOf(item: Element | undefined): string | null {
    return item ? list.authorOf(item) : null;
  }

  /** By where it stands. */
  function answeredBy(index: number): Answer | null {
    const item = items[index];
    if (!item) return null;
    const asAnswer = (one: Element): Answer => ({ id: idOf(one), to: authorOf(one) });
    const outer = list.outerOf(item);
    if (outer) return asAnswer(outer);
    const higher = before.get(item);
    if (higher) return higher === 'unknown' ? null : asAnswer(higher);
    if (rule.joined && list.find(rule.joined, item).length > 0) {
      const last = items[index - 1];
      return last && areNeighbors(last, item) ? asAnswer(last) : null;
    }
    return isBelow.has(item) ? memory.about : null;
  }
}

/** The closest one before each that is less deep. Those that are not deep at all have none. */
function depths({ rule, items, value }: Listed): ReadonlyMap<Element, Element | 'unknown'> {
  const found = new Map<Element, Element | 'unknown'>();
  if (!rule.depth) return found;
  const open: { readonly item: Element; readonly depth: number }[] = [];
  for (const item of items) {
    const text = value([rule.depth], item);
    const depth = text === null ? Number.NaN : Number(text);
    if (!(depth >= 0)) continue;
    while ((open.at(-1)?.depth ?? -1) >= depth) open.pop();
    // The one it answers can be on the page before.
    if (depth > 0) found.set(item, open.at(-1)?.item ?? 'unknown');
    open.push({ item, depth });
  }
  return found;
}

/** The entries that come after what the page is about, as far as somebody can tell. */
function placesBelow(
  { rule, items, idOf, authorOf, value, find }: Listed,
  memory: Memory,
): Set<Element> {
  const below = new Set<Element>();
  const { page } = rule;
  if (!page) return below;
  const id = value(page.id, null);
  if (id && id !== memory.about?.id) {
    memory.isListed = false;
    memory.isBelow.clear();
  }
  const subject = id ? items.find((item) => idOf(item) === id) : undefined;
  if (id) {
    const author = value(page.author, null) ?? (subject ? authorOf(subject) : null);
    memory.about = { id, to: author };
  }
  if (!memory.about) return below;
  if (subject) memory.isListed = true;

  const ends = page.end ? find(page.end, null) : [];
  // Null while nobody knows, as at the first entry after a jump down the page.
  let is: boolean | null = memory.isListed ? null : true;
  let last: Element | null = null;
  for (const item of items) {
    const name = idOf(item);
    const known: boolean | undefined = name ? memory.isBelow.get(name) : undefined;
    const from = last;
    if (known !== undefined) is = known;
    else if (from && ends.some((end) => isAfter(from, end) && isAfter(end, item))) is = false;
    if (is && item !== subject) below.add(item);
    if (is !== null && name && item !== subject) memory.isBelow.set(name, is);
    if (item === subject) is = true;
    last = item;
  }
  return below;
}

import type { EntryRule, Mark, Sign } from '@bendyline/gloren';
import { type PickedEntry, all, itemsOf, ownIn, pickEntries } from './entries.ts';

/** A site shows a Like at once, or when its server has answered. Later, it was not the person's press. */
const COUNTS_MS = 5_000;

/** The entries as they were just before the person pressed a button or a key. */
interface Press {
  readonly at: number;
  /** What they pressed is in this entry. Null when it is in none. */
  readonly id: string | null;
  readonly marked: Map<string, boolean>;
}

interface Following {
  rule: EntryRule;
  press: Press | null;
  /** What was found since somebody asked last. */
  readonly liked: Map<string, PickedEntry>;
  readonly unliked: Set<string>;
}

export interface MarksRead {
  /** Unchecked, like all that comes from a page. */
  readonly liked: readonly PickedEntry[];
  readonly unliked: readonly string[];
}

/** This file is handed to the page many times, and the page cannot see what is here. */
const world = globalThis as { glorenMarks?: Following };

/**
 * Follow what the person likes on this page. Only what they pressed counts, and only what
 * changes then: not what they liked before and scroll to now, and not what a script clicks.
 */
export function followMarks(rule: EntryRule): void {
  if (world.glorenMarks) {
    world.glorenMarks.rule = rule;
    return;
  }
  const following: Following = { rule, press: null, liked: new Map(), unliked: new Set() };
  world.glorenMarks = following;
  const pressed = (event: Event, target: unknown) => {
    if (!event.isTrusted) return;
    look(following);
    const item = target instanceof Element ? target.closest(following.rule.item) : null;
    const items = itemsOf(following.rule);
    following.press = {
      at: performance.now(),
      id: items.find(([, one]) => one === item)?.[0] ?? null,
      marked: likesOf(following.rule, items),
    };
  };
  const options = { capture: true, passive: true };
  addEventListener('pointerdown', (event) => pressed(event, event.target), options);
  addEventListener(
    'keydown',
    (event) => {
      // What they write means nothing here.
      const { activeElement } = document;
      if (!activeElement?.matches('input, textarea, [contenteditable]')) {
        pressed(event, activeElement);
      }
    },
    options,
  );
}

/** What the person did since this was last asked. */
export function marksSince(): MarksRead | null {
  const following = world.glorenMarks;
  if (!following) return null;
  look(following);
  const read = { liked: [...following.liked.values()], unliked: [...following.unliked] };
  following.liked.clear();
  following.unliked.clear();
  return read;
}

/** What the site shows on an entry that the person did to it. */
export const marksOn = ({ marks, item: selector }: EntryRule, item: Element): Mark[] =>
  (Object.entries(marks) as [Mark, readonly Sign[]][]).flatMap(([mark, signs]) =>
    signs.some((sign) => signIn(item, sign, selector).length > 0) ? [mark] : [],
  );

/** A closed shadow root stays closed, for this looks at a page as its own scripts could. */
const signIn = (item: Element, sign: Sign, items: string): Element[] =>
  typeof sign === 'string'
    ? ownIn(item, sign, items)
    : item.shadowRoot
      ? all(item.shadowRoot, sign.shadow)
      : [];

/** A page can show an entry twice, as beside its picture, and mark only one of them. */
function likesOf(
  rule: EntryRule,
  items: readonly (readonly [id: string, item: Element])[],
): Map<string, boolean> {
  const marked = new Map<string, boolean>();
  for (const [id, item] of items) {
    const isMarked = marksOn(rule, item).includes('liked');
    marked.set(id, isMarked || marked.get(id) === true);
  }
  return marked;
}

function look({ rule, press, liked, unliked }: Following): void {
  if (!press || performance.now() - press.at > COUNTS_MS) return;
  const others = [...likesOf(rule, itemsOf(rule))].filter(([id, isMarked]) => {
    const before = press.marked.get(id);
    return before !== undefined && before !== isMarked;
  });
  for (const [id, isMarked] of others) press.marked.set(id, isMarked);
  // The button can be beside its entry, as next to a large picture. Then one entry changes, and
  // when more do, it was the site.
  const own = press.id === null && others.length > 1 ? [] : others;
  const isNew = new Set<string>();
  for (const [id, isMarked] of own) {
    if (press.id !== null && press.id !== id) continue;
    liked.delete(id);
    if (isMarked) isNew.add(id);
    else unliked.add(id);
  }
  if (isNew.size === 0) return;
  for (const entry of pickEntries(rule, isNew)) {
    liked.set(entry.id, entry);
    unliked.delete(entry.id);
  }
}

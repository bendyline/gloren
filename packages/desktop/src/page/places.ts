import type { EntryRule, Mark, Place } from '@bendyline/gloren';
import { isShown } from './dom.ts';
import { type EntriesRead, all, itemsOf, readEntries, readPlace } from './entries.ts';
import { marksOn } from './marks.ts';

/** While something moves, every frame counts. Afterwards, a look now and then is enough. */
const RESTS_MS = 300;
const REST_MS = 200;
/** A list that only draws what is in view puts other posts into the same elements. */
const LOOK_MS = 1_000;
/** This close to its top, in pixels, a list begins with what is first in it now. */
const TOP = 50;
/** How long a list may take to draw what comes into view. */
const DRAWS_MS = 700;

/** Where a post is in the visible part of the page, in its pixels. */
export interface PlaceRead {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** What the person did to it, as the site shows it. */
  readonly marks: readonly Mark[];
}

export interface PlacesRead {
  readonly places: readonly PlaceRead[];
  /** Those that are in the list, also where it has taken them out because they are far away. */
  readonly there: readonly string[];
}

/** The posts around what the person sees, unchecked like all that comes from a page. */
export interface NearbyRead {
  readonly entries: EntriesRead;
  /** Those in view, from the top down, and those up to `beyond` screens further. */
  readonly near: readonly { readonly id: string; readonly marks: readonly Mark[] }[];
  /** Who is signed in. */
  readonly account: string | null;
}

export function readNearby(rule: EntryRule, beyond: number, account: readonly Place[]): NearbyRead {
  const near = new Map<string, { id: string; marks: readonly Mark[] }>();
  const items = itemsOf(rule);
  remember(items);
  for (const [id, item] of items) {
    if (near.has(id) || !isInView(item, rule.item, beyond)) continue;
    near.set(id, { id, marks: marksOn(rule, item) });
  }
  return { entries: readEntries(rule), near: [...near.values()], account: readPlace(account) };
}

/** The posts that the person can read now. */
export const postsInView = (rule: EntryRule): string[] => [
  ...new Set(itemsOf(rule).flatMap(([id, item]) => (isInView(item, rule.item, 0) ? [id] : []))),
];

/**
 * Where an entry is, without those that are in it, such as the answers to a comment. They have places
 * of their own, and with all of them it could be longer than the window.
 */
function boxOf(item: Element, items: string): DOMRect {
  const box = item.getBoundingClientRect();
  const inner = all(item, items).find(isShown)?.getBoundingClientRect();
  if (!inner || inner.top <= box.top) return box;
  return new DOMRect(box.x, box.y, box.width, Math.min(box.height, inner.top - box.top));
}

/** Whether enough of it to read is there, and nothing over it. */
function isInView(item: Element, items: string, beyond: number): boolean {
  if (!isShown(item)) return false;
  const box = boxOf(item, items);
  const seen = Math.min(box.bottom, innerHeight * (1 + beyond)) - Math.max(box.top, 0);
  return seen >= Math.min(box.height, innerHeight) / 2 && isOnTop(item, box);
}

interface Following {
  rule: EntryRule;
  ids: ReadonlySet<string>;
  items: Map<string, Element>;
  lookedAt: number;
  /** What was told last. */
  last: string;
  movedAt: number;
}

/** Where the posts of a list are, from its top, also of those that it has taken out since. */
interface Listed {
  readonly url: string;
  readonly scroller: Element;
  readonly tops: Map<string, number>;
}

/** This file is handed to the page many times, and the page cannot see what is here. */
const world = globalThis as {
  glorenPlaces?: Following;
  glorenListed?: Listed;
  glorenShows?: AbortController;
};

const listed = (): Listed | undefined =>
  world.glorenListed?.url === location.href ? world.glorenListed : undefined;

/** Keep in mind where these posts are. */
function remember(items: readonly (readonly [id: string, item: Element])[]): void {
  const shown = items.filter(([, item]) => isShown(item));
  const [first] = shown;
  // While a list is drawn again, it says nothing.
  if (!first) return;
  const scroller = scrollerOf(first[1]);
  const from = scroller.scrollTop;
  const tops = new Map<string, number>();
  for (const [id, item] of shown) {
    if (!tops.has(id)) tops.set(id, from + item.getBoundingClientRect().top);
  }
  const before = listed();
  if (before?.scroller !== scroller || isOther(before.tops, tops, from)) {
    world.glorenListed = { url: location.href, scroller, tops };
  } else for (const [id, top] of tops) before.tops.set(id, top);
}

/**
 * Whether a site has put another list in the place of the one before, without another address. That
 * shows at the top, where a list begins as it did, except for a post that was taken out of it. Then
 * this forgets that one.
 */
function isOther(
  before: Map<string, number>,
  now: ReadonlyMap<string, number>,
  from: number,
): boolean {
  if (from >= TOP) return false;
  const inView = (tops: ReadonlyMap<string, number>) =>
    [...tops].flatMap(([id, top]) => (top >= 0 && top < from + innerHeight ? [id] : []));
  const seen = inView(now);
  // It may still show what was in view before it moved here.
  if (seen.length === 0) return false;
  const known = seen.filter((id) => before.has(id));
  const lost = inView(before).filter((id) => !now.has(id));
  if (known.length <= lost.length) return true;
  for (const id of lost) before.delete(id);
  return false;
}

/** What moves when the person scrolls this post: the page, or a part of it. */
function scrollerOf(item: Element): Element {
  const page = document.scrollingElement ?? document.documentElement;
  for (let at = item.parentElement; at && at !== document.body; at = at.parentElement) {
    if (at === page) break;
    const isLonger = at.scrollHeight > at.clientHeight;
    if (isLonger && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return page;
}

/** Say from now on where these posts are. */
export function followPlaces(rule: EntryRule, ids: readonly string[]): void {
  world.glorenPlaces = {
    rule,
    ids: new Set(ids),
    items: new Map(),
    lookedAt: Number.NEGATIVE_INFINITY,
    last: '',
    movedAt: performance.now(),
  };
}

/** Where they are, once something moved since the last call, or after `longest`. */
export function placesMoved(longest: number): Promise<PlacesRead | null> {
  const until = performance.now() + longest;
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const done = (places: PlacesRead | null) => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      removeEventListener('scroll', soon, true);
      removeEventListener('resize', soon);
      resolve(places);
    };
    const look = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      const following = world.glorenPlaces;
      if (!following) return done(null);
      const now = performance.now();
      const places = {
        places: placesOf(following, now),
        there: [...following.ids].filter((id) => listed()?.tops.has(id)),
      };
      const said = JSON.stringify(places);
      if (said !== following.last || now >= until) {
        if (said !== following.last) following.movedAt = now;
        following.last = said;
        return done(places);
      }
      if (now - following.movedAt < RESTS_MS) soon();
      else timer = setTimeout(look, Math.min(REST_MS, until - now));
    };
    const soon = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(look);
      // A page that nobody sees draws no frames.
      timer = setTimeout(look, Math.max(REST_MS, until - performance.now()));
    };
    addEventListener('scroll', soon, { capture: true, passive: true });
    addEventListener('resize', soon, { passive: true });
    look();
  });
}

function placesOf(following: Following, now: number): PlaceRead[] {
  const { rule, ids, items, lookedAt } = following;
  const isLost = [...items.values()].some((item) => !item.isConnected);
  if (isLost || now - lookedAt > LOOK_MS) {
    following.lookedAt = now;
    items.clear();
    const all = itemsOf(rule);
    remember(all);
    for (const [id, item] of all) {
      // A page can have a post twice, and show only one of them.
      if (ids.has(id) && !items.has(id) && isShown(item)) items.set(id, item);
    }
  }
  return [...items].flatMap(([id, item]) => {
    const box = boxOf(item, rule.item);
    if (box.width === 0 || box.height === 0 || !isOnTop(item, box)) return [];
    return [{ id, ...placeOf(box), marks: marksOn(rule, item) }];
  });
}

/** Whether nothing lies over it, as a large picture or a form of the site does. */
function isOnTop(item: Element, box: DOMRect): boolean {
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, innerHeight);
  const left = Math.max(box.left, 0);
  const right = Math.min(box.right, innerWidth);
  // Out of view, where nobody can say.
  if (bottom <= top || right <= left) return true;
  return [0.5, 0.15, 0.85].some((part) => {
    const at = document.elementFromPoint((left + right) / 2, top + (bottom - top) * part);
    return at !== null && (item.contains(at) || at.contains(item));
  });
}

/** As the person sees it, also after they zoomed in with two fingers. */
function placeOf({ left, top, width, height }: DOMRect) {
  const { offsetLeft, offsetTop, scale } = visualViewport ?? {
    offsetLeft: 0,
    offsetTop: 0,
    scale: 1,
  };
  return {
    x: Math.round((left - offsetLeft) * scale),
    y: Math.round((top - offsetTop) * scale),
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

/** In this order around the place where a post was, in screens. What is above it may have grown. */
const AROUND = [0, 1, -1, 2, -2];
/** What the person does to scroll by themselves. */
const TAKES_OVER = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/**
 * Bring a post into view, for the person who asked to see it. A list that has taken it out draws it
 * again near the place where it was. False when it is not there any more. Then the page is back where
 * it was.
 */
export async function showPost(rule: EntryRule, id: string, longest: number): Promise<boolean> {
  world.glorenShows?.abort();
  const shows = new AbortController();
  world.glorenShows = shows;
  const { signal } = shows;
  const until = performance.now() + longest;
  const isOver = () => signal.aborted || performance.now() >= until;
  for (const type of TAKES_OVER) {
    addEventListener(type, () => shows.abort(), { capture: true, passive: true, signal });
  }
  const find = () => itemsOf(rule).find(([one, item]) => one === id && isShown(item))?.[1];
  const last = listed();
  const top = last?.tops.get(id);
  try {
    let item = find();
    if (!item && last && top !== undefined) {
      const { scroller } = last;
      const from = scroller.scrollTop;
      for (const screens of AROUND) {
        if (item || isOver()) break;
        const to = top + (screens - 0.2) * innerHeight;
        scroller.scrollTo({ top: to, behavior: 'instant' });
        const drawn = performance.now() + DRAWS_MS;
        while (!item && !isOver() && performance.now() < drawn) {
          await pause();
          item = find();
        }
      }
      if (!item && !signal.aborted) {
        last.tops.delete(id);
        scroller.scrollTo({ top: from, behavior: 'instant' });
      }
    }
    // Where the person went on by themselves, nobody knows whether it is there.
    if (!item) return signal.aborted;
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // What is drawn on the way can move it again.
    for (let round = 0; round < 5 && item && !isOver(); round += 1) {
      const off = awayBy(boxOf(item, rule.item));
      if (Math.abs(off) < 2) break;
      const scroller = scrollerOf(item);
      const from = scroller.scrollTop;
      const glides = round === 0 && !isCalm && Math.abs(off) < 2 * innerHeight;
      scroller.scrollBy({ top: off, behavior: glides ? 'smooth' : 'instant' });
      for (let rests = 0, at = Number.NaN; rests < 3 && !isOver(); at = scroller.scrollTop) {
        await pause();
        rests = scroller.scrollTop === at ? rests + 1 : 0;
      }
      // At its end, a list goes no further.
      if (scroller.scrollTop === from) break;
      item = find();
    }
    return true;
  } finally {
    shows.abort();
  }
}

/** Not a frame: a window that is covered draws none. */
const pause = () => new Promise((done) => setTimeout(done, 40));

/** How far a post is from where one can read it well, below what a site keeps at its top. */
function awayBy({ top, bottom, height }: DOMRect): number {
  if (top >= innerHeight * 0.1 && bottom <= innerHeight) return 0;
  return top - Math.max(innerHeight * 0.15, (innerHeight - height) / 2);
}

import { join } from 'node:path';
import {
  type AdviceCard,
  CARD_CHANNELS,
  type CardShown,
  type EntryRule,
  type Mark,
} from '@bendyline/gloren';
import { type BaseWindow, type Session, type WebContents, WebContentsView } from 'electron';
import { type Box, CARD_EDGE, type PlacedCard, placeCards } from './card-places.ts';
import { marksFrom } from './entry-rules.ts';
import { followPlaces, placesMoved } from './page-text.ts';
import { CARD_URL } from './renderer-origin.ts';

const PRELOAD = join(import.meta.dirname, '..', 'preload', 'card.cjs');
/** Each is a page of its own, so there are only a few, which show one post after another. */
const MOST_VIEWS = 5;
const HIGHEST = 600;
/** How long the page answers at the latest, also when nothing moves. */
const ANSWER_MS = 1_000;
const AGAIN_MS = 500;
/**
 * Cards follow a page that scrolls, about one frame behind it. When it moves this far from one answer
 * to the next, and does so again at once, as while the page is busy, they would only lag. Then they
 * wait until it rests. A single jump is one notch of a wheel.
 */
const JUMP = 40;
const RESTS_MS = 140;
/** A little longer than it takes in `styles.css`. */
const FLASHES_MS = 2_000;
/** How long a card may take to be there before nobody waits for its flash any more. */
const FLASH_WAITS_MS = 4_000;

/** The page that the cards are for. */
export interface CardTarget {
  readonly contents: WebContents;
  readonly rule: EntryRule;
  /** The person put the cards away. It still knows which posts are there. */
  readonly hidden: boolean;
}

export interface LayerCard {
  readonly card: AdviceCard;
  readonly unfolded: boolean;
}

interface PostPlace extends Box {
  readonly marks: readonly Mark[];
}

interface CardView {
  readonly view: WebContentsView;
  /** Its page is there and listens. */
  isReady: boolean;
  /** The card it shows. Null while it waits for one. */
  card: string | null;
  /** What it was told last. */
  told: CardShown | null;
  height: number | null;
}

interface Options {
  readonly window: BaseWindow;
  readonly session: Session;
  /** Views were added, so the order of all of them has to be made again. */
  restack(): void;
  pressed(input: Electron.Input): boolean;
  /** What the site shows on a post that the person did to it. */
  marked(id: string, marks: readonly Mark[]): void;
  /** Which of the posts with a card are in the list of the page. */
  there(ids: readonly string[]): void;
}

/**
 * The cards of one window. They float over the page and are no part of it: the page neither sees them
 * nor can it reach them. Each has a view of its own, because a view takes all clicks in its box.
 */
export class CardLayer {
  readonly #options: Options;
  #views: CardView[] = [];
  #target: CardTarget | null = null;
  #cards: readonly LayerCard[] = [];
  /** Where the page is in the window. Null while the page of the cards is not in front. */
  #stage: Box | null = null;
  #front: { readonly contents: WebContents; readonly box: Box } | null = null;
  #posts: ReadonlyMap<string, PostPlace> = new Map();

  #following: symbol | null = null;
  /** Set while the page moves too fast for the cards. */
  #moving: NodeJS.Timeout | null = null;
  #jumpedAt = Number.NEGATIVE_INFINITY;
  /** The card that shows where its post is. */
  #flash: { readonly id: string; isSeen: boolean; timer: NodeJS.Timeout } | null = null;

  constructor(options: Options) {
    this.#options = options;
  }

  get views(): readonly WebContentsView[] {
    return this.#views.map(({ view }) => view);
  }

  /** Which card this is the page of, if it is one of them. */
  cardOf(contents: WebContents): string | null {
    return this.#of(contents)?.card ?? null;
  }
  has(contents: WebContents): boolean {
    return this.#of(contents) !== undefined;
  }
  #of(contents: WebContents): CardView | undefined {
    return this.#views.find(({ view }) => view.webContents === contents);
  }

  /** What to show from now on. The first cards count most. */
  show(target: CardTarget | null, cards: readonly LayerCard[]): void {
    const isSame =
      target !== null &&
      target.contents === this.#target?.contents &&
      target.rule === this.#target.rule &&
      postsIn(cards).join('\n') === postsIn(this.#cards).join('\n');
    this.#cards = target ? cards : [];
    this.#target = target;
    if (!isSame) {
      this.#following = null;
      const posts = new Set(postsIn(this.#cards));
      this.#posts = new Map([...this.#posts].filter(([id]) => posts.has(id)));
    }
    this.#arrange();
  }

  /**
   * Flash a card as soon as it is there, so that the person sees which post it is about. Until that is
   * over, it comes before all others, and shows also while the cards are put away.
   */
  flash(id: string): void {
    // Once more, if it still does.
    this.#endFlash();
    this.#flash = { id, isSeen: false, timer: setTimeout(() => this.#endFlash(), FLASH_WAITS_MS) };
    this.#place();
  }

  #endFlash(): void {
    if (!this.#flash) return;
    clearTimeout(this.#flash.timer);
    this.#flash = null;
    this.#place();
  }

  /** Whether this card flashes now that the person can see it. */
  #flashes(id: string): boolean {
    const flash = this.#flash;
    if (flash?.id !== id) return false;
    if (!flash.isSeen) {
      flash.isSeen = true;
      clearTimeout(flash.timer);
      flash.timer = setTimeout(() => this.#endFlash(), FLASHES_MS);
    }
    return true;
  }

  /** Which page is in front, and where it is in the window. */
  setStage(contents: WebContents | null, box: Box): void {
    this.#front = contents && { contents, box };
    if (this.#views.length > 0 || this.#target) this.#arrange();
  }

  #arrange(): void {
    const { contents, box } = this.#front ?? {};
    // While the tabs change, the cards still belong to the one before.
    this.#stage = (contents && contents === this.#target?.contents && box) || null;
    this.#follow();
    this.#place();
  }

  /** The page of a card is there. */
  ready(contents: WebContents): void {
    const found = this.#of(contents);
    if (!found) return;
    found.isReady = true;
    found.told = null;
    this.#place();
  }

  sized(contents: WebContents, height: number): void {
    const found = this.#of(contents);
    if (!found?.card) return;
    // With the room for its shadow above and below.
    const whole = Math.min(HIGHEST, Math.ceil(height) + 2 * CARD_EDGE);
    if (found.height === whole) return;
    found.height = whole;
    this.#place();
  }

  close(): void {
    this.show(null, []);
    this.#endFlash();
    if (this.#moving) clearTimeout(this.#moving);
    for (const { view } of this.#views) view.webContents.close();
    this.#views = [];
  }

  /** Ask the page where the posts are, again and again, as it cannot call by itself. */
  #follow(): void {
    const target = this.#target;
    const ids = postsIn(this.#cards);
    if (!target || !this.#stage || ids.length === 0) {
      this.#following = null;
      return;
    }
    if (this.#following) return;
    const run = Symbol('following');
    this.#following = run;
    const { contents, rule } = target;
    const isOver = () => this.#following !== run || contents.isDestroyed();
    void (async () => {
      let isKnown = false;
      while (!isOver()) {
        if (!isKnown) await followPlaces(contents, rule, ids);
        if (isOver()) return;
        const found = await placesMoved(contents, ANSWER_MS);
        if (isOver()) return;
        const { places, there } = (found ?? {}) as Record<string, unknown>;
        isKnown = Array.isArray(places) && Array.isArray(there);
        const known = new Set(ids);
        this.#moved(postsFrom(places, known, contents.getZoomFactor()));
        if (isKnown) {
          const its = new Set((there as unknown[]).slice(0, 1_000));
          this.#options.there(ids.filter((id) => its.has(id)));
        }
        if (!isKnown) await new Promise((done) => setTimeout(done, AGAIN_MS));
      }
    })().catch((error: Error) => console.warn(`[advice] ${error.message}`));
  }

  #moved(posts: ReadonlyMap<string, PostPlace>): void {
    const before = this.#posts;
    this.#posts = posts;
    for (const [id, { marks }] of posts) {
      if (marks.join() !== (before.get(id)?.marks.join() ?? '')) this.#options.marked(id, marks);
    }
    const furthest = Math.max(
      0,
      ...[...posts].map(([id, { x, y }]) => {
        const last = before.get(id);
        return last ? Math.max(Math.abs(last.x - x), Math.abs(last.y - y)) : 0;
      }),
    );
    const now = performance.now();
    const isJump = furthest > JUMP;
    const jumpsAgain = isJump && now - this.#jumpedAt < RESTS_MS;
    if (isJump) this.#jumpedAt = now;
    if (jumpsAgain || (this.#moving && furthest > 0)) {
      if (this.#moving) clearTimeout(this.#moving);
      this.#moving = setTimeout(() => {
        this.#moving = null;
        this.#place();
      }, RESTS_MS);
    }
    this.#place();
  }

  /** Give each card a view, and each view its place. */
  #place(): void {
    if (this.#options.window.isDestroyed()) return;
    const stage = this.#stage;
    const known = new Set(this.#cards.map(({ card }) => card.id));
    for (const one of this.#views) if (one.card && !known.has(one.card)) this.#release(one);
    const isFlash = ({ id }: { readonly id: string }) => id === this.#flash?.id;
    const cards = this.#target?.hidden
      ? this.#cards.filter(({ card }) => isFlash(card))
      : flashFirst(this.#cards, ({ card }) => isFlash(card));
    const all = stage
      ? placeCards(
          cards.flatMap(({ card, unfolded }) => {
            const post = card.kind === 'post' ? this.#posts.get(card.id) : null;
            if (post === undefined) return [];
            const height =
              this.#views.find((one) => one.card === card.id)?.height ?? UNKNOWN_HEIGHT;
            return [{ id: card.id, post, height, unfolded }];
          }),
          stage,
        )
      : [];
    const placed = flashFirst(all, isFlash).slice(0, MOST_VIEWS);
    const wanted = new Set(placed.map(({ id }) => id));
    for (const one of placed) this.#fill(one, wanted, stage as Box);
    for (const one of this.#views) {
      if (!one.card || !wanted.has(one.card)) this.#hide(one);
    }
  }

  #fill({ id, form, folds, box }: PlacedCard, wanted: ReadonlySet<string>, stage: Box): void {
    const found = this.#cards.find(({ card }) => card.id === id);
    const one =
      this.#views.find(({ card }) => card === id) ??
      this.#views.find(({ card }) => card === null) ??
      (this.#views.length < MOST_VIEWS ? this.#open() : undefined) ??
      this.#views.find(({ card }) => card !== null && !wanted.has(card));
    if (!found || !one) return;
    if (one.card !== id) {
      this.#release(one);
      one.card = id;
    }
    // Until it said how high it is, it would jump.
    const isMeasured = form === 'mark' || one.height !== null;
    const rests = !this.#moving || found.card.kind !== 'post';
    const isVisible = one.isReady && isMeasured && rests;
    const flashes = isVisible && this.#flashes(id);
    const shown: CardShown = { card: found.card, form, folds, flashes };
    this.#tell(one, shown);
    one.view.setBounds({ ...box, x: stage.x + box.x, y: stage.y + box.y });
    setVisible(one.view, isVisible);
  }

  #tell(one: CardView, shown: CardShown): void {
    if (!one.isReady || JSON.stringify(one.told) === JSON.stringify(shown)) return;
    one.told = shown;
    one.view.webContents.send(CARD_CHANNELS.show, shown);
  }

  #hide(one: CardView): void {
    setVisible(one.view, false);
    // Else its next flash would be no news to it.
    if (one.told?.flashes) this.#tell(one, { ...one.told, flashes: false });
  }

  #release(one: CardView): void {
    this.#hide(one);
    one.card = null;
    one.told = null;
    one.height = null;
  }

  #open(): CardView {
    const view = new WebContentsView({
      webPreferences: {
        preload: PRELOAD,
        session: this.#options.session,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        spellcheck: true,
        backgroundThrottling: false,
        transparent: true,
      },
    });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    view.webContents.on('before-input-event', (event, input) => {
      if (this.#options.pressed(input)) event.preventDefault();
    });
    const one: CardView = { view, isReady: false, card: null, told: null, height: null };
    this.#views.push(one);
    this.#options.restack();
    view.webContents.loadURL(CARD_URL).catch(() => {});
    return one;
  }
}

/** What a card is thought to need until its page has measured it. */
const UNKNOWN_HEIGHT = 120;

const setVisible = (view: WebContentsView, visible: boolean): void => {
  if (view.getVisible() !== visible) view.setVisible(visible);
};

const flashFirst = <T>(cards: readonly T[], isFlash: (card: T) => boolean): T[] =>
  [...cards].sort((a, b) => Number(isFlash(b)) - Number(isFlash(a)));

const postsIn = (cards: readonly LayerCard[]): string[] =>
  cards.flatMap(({ card }) => (card.kind === 'post' ? [card.id] : [])).sort();

/** What a page says about the places of its posts, checked, in the pixels of the window. */
export function postsFrom(
  found: unknown,
  ids: ReadonlySet<string>,
  zoom: number,
): ReadonlyMap<string, PostPlace> {
  const posts = new Map<string, PostPlace>();
  if (!Array.isArray(found)) return posts;
  for (const one of found.slice(0, 100)) {
    const { id, x, y, width, height, marks } = (one ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !ids.has(id)) continue;
    const numbers = [x, y, width, height].map((value) => Math.round(Number(value) * zoom));
    if (!numbers.every((value) => Number.isFinite(value) && Math.abs(value) < 1e6)) continue;
    const [left, top, wide, high] = numbers as [number, number, number, number];
    if (wide <= 0 || high <= 0) continue;
    posts.set(id, { x: left, y: top, width: wide, height: high, marks: marksFrom(marks) });
  }
  return posts;
}

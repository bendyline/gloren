import type { CardForm } from '@bendyline/gloren';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Around a card, for its shadow. Its own view has to be this much larger. */
export const CARD_EDGE = 8;
export const CARD_WIDTH = 288 + 2 * CARD_EDGE;
export const MARK: { readonly width: number; readonly height: number } = {
  width: 34 + 2 * CARD_EDGE,
  height: 28 + 2 * CARD_EDGE,
};
/** From the edges of the stage and between two cards, not counting their own edges. */
const GAP = 4;
/** Less than this of a post in view is no reason for a card. */
const LEAST_SEEN = 48;

export interface CardToPlace {
  readonly id: string;
  /** Where its post is on the stage. Null for a card in the lower right corner. */
  readonly post: Box | null;
  /** How high the whole card is. */
  readonly height: number;
  /** The person opened it from its mark. */
  readonly unfolded: boolean;
}

export interface PlacedCard {
  readonly id: string;
  readonly form: CardForm;
  readonly folds: boolean;
  readonly box: Box;
}

interface Seen extends CardToPlace {
  readonly post: Box;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Where the cards go on a stage of this size. The first ones count most. None leaves the stage or
 * lies over another one, and each is beside its own post. What has no room for that becomes a mark,
 * or is left out.
 */
export function placeCards(
  cards: readonly CardToPlace[],
  stage: { readonly width: number; readonly height: number },
): PlacedCard[] {
  const placed: PlacedCard[] = [];
  const corner = cards.find(({ post }) => post === null);
  if (corner) {
    const isWide = stage.width >= 3 * CARD_WIDTH;
    const form = isWide || corner.unfolded ? 'card' : 'mark';
    const size = sizeOf(corner, form);
    const x = stage.width - GAP - size.width;
    const y = stage.height - GAP - size.height;
    if (x >= 0 && y >= 0) {
      placed.push({
        id: corner.id,
        form,
        folds: !isWide && form === 'card',
        box: { x, y, ...size },
      });
    }
  }
  const seen = cards.flatMap((card): Seen[] => {
    if (!card.post) return [];
    const top = Math.max(card.post.y, 0);
    const bottom = Math.min(card.post.y + card.post.height, stage.height);
    const isSeen = bottom - top >= Math.min(LEAST_SEEN, card.post.height);
    return isSeen ? [{ ...card, post: card.post, top, bottom }] : [];
  });

  // An open one comes first, as the person asked for it, and lies over its post.
  const opened = seen.find((card) => card.unfolded && !hasRoom(card, stage.width));
  if (opened) {
    const size = sizeOf(opened, 'card');
    const x = clamp(edgeOf(opened) - size.width / 2, GAP, stage.width - GAP - size.width);
    const y = clamp(opened.top, GAP, floorAt(placed, x, size.width, stage) - size.height);
    const box = { x, y, ...size };
    if (isInside(box, stage)) {
      // On a low stage there is no room for the one in the corner as well.
      if (placed.some((other) => overlap(other.box, box))) placed.length = 0;
      placed.push({ id: opened.id, form: 'card', folds: true, box });
    }
  }

  const others = seen.filter((card) => card !== opened);
  const beside = besidePosts(
    others.filter((card) => hasRoom(card, stage.width)),
    placed,
    stage,
  );
  placed.push(...beside);
  for (const card of others) {
    if (beside.some(({ id }) => id === card.id)) continue;
    const x = clamp(edgeOf(card) - MARK.width / 2, 0, stage.width - MARK.width);
    const box = { x, y: clamp(card.top, 0, stage.height - MARK.height), ...MARK };
    const isFree = placed.every((other) => !overlap(other.box, box));
    if (isFree && isInside(box, stage)) {
      placed.push({ id: card.id, form: 'mark', folds: false, box });
    }
  }
  return placed;
}

const edgeOf = ({ post }: Seen): number => post.x + post.width;
const hasRoom = (card: Seen, width: number): boolean =>
  edgeOf(card) >= 0 && edgeOf(card) + 2 * GAP + CARD_WIDTH <= width;

/** Whole cards in the room to the right of the posts, as many as fit there. */
function besidePosts(
  cards: readonly Seen[],
  placed: readonly PlacedCard[],
  stage: { readonly width: number; readonly height: number },
): PlacedCard[] {
  // The least important one leaves until the others fit.
  for (let count = cards.length; count > 0; count -= 1) {
    const some = cards.slice(0, count).sort((a, b) => a.post.y - b.post.y || a.post.x - b.post.x);
    const boxes = some.map((card): Box => {
      const x = Math.round(edgeOf(card) + GAP);
      return { x, y: Math.max(card.top, GAP), width: CARD_WIDTH, height: card.height };
    });
    // First each below the one before it, then up again from below.
    let below = GAP;
    for (const [index, box] of boxes.entries()) {
      boxes[index] = { ...box, y: Math.max(box.y, below) };
      below = (boxes[index]?.y ?? 0) + box.height;
    }
    for (let index = boxes.length - 1; index >= 0; index -= 1) {
      const box = boxes[index] as Box;
      const next = boxes[index + 1]?.y ?? Number.POSITIVE_INFINITY;
      const floor = Math.min(next, floorAt(placed, box.x, box.width, stage));
      boxes[index] = { ...box, y: Math.min(box.y, floor - box.height) };
    }
    const fits = boxes.every((box, index) => {
      const card = some[index] as Seen;
      const least = Math.min(LEAST_SEEN, card.bottom - card.top) / 2;
      const isBeside = box.y + box.height >= card.top + least && box.y <= card.bottom - least;
      return isInside(box, stage) && isBeside && placed.every((one) => !overlap(one.box, box));
    });
    if (fits) {
      return some.map(({ id }, index) => {
        return { id, form: 'card', folds: false, box: boxes[index] as Box };
      });
    }
  }
  return [];
}

const sizeOf = ({ height }: CardToPlace, form: CardForm) =>
  form === 'card' ? { width: CARD_WIDTH, height } : MARK;

/** How far down a card can go here, above what is there already. */
function floorAt(
  placed: readonly PlacedCard[],
  x: number,
  width: number,
  stage: { readonly height: number },
): number {
  const inTheWay = placed.filter(({ box }) => box.x < x + width && x < box.x + box.width);
  return Math.min(stage.height - GAP, ...inTheWay.map(({ box }) => box.y));
}

const clamp = (value: number, least: number, most: number): number =>
  Math.round(Math.max(least, Math.min(value, most)));

const overlap = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const isInside = (box: Box, stage: { readonly width: number; readonly height: number }): boolean =>
  box.x >= 0 &&
  box.y >= 0 &&
  box.x + box.width <= stage.width &&
  box.y + box.height <= stage.height;

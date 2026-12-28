import { describe, expect, it } from 'vitest';
import { type Box, CARD_WIDTH, type CardToPlace, MARK, placeCards } from './card-places.ts';

const STAGE = { width: 1200, height: 800 };
const card = (id: string, post: Partial<Box> | null, more: Partial<CardToPlace> = {}) => ({
  id,
  post: post && { x: 200, y: 0, width: 600, height: 200, ...post },
  height: 120,
  unfolded: false,
  ...more,
});
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const formsOf = (cards: readonly CardToPlace[], stage = STAGE) =>
  Object.fromEntries(placeCards(cards, stage).map(({ id, form }) => [id, form]));

describe('where cards go', () => {
  it('is to the right of their posts, at their upper edge', () => {
    const [one] = placeCards([card('a', { y: 100 })], STAGE);
    expect(one).toMatchObject({ id: 'a', form: 'card', folds: false });
    expect(one?.box).toEqual({ x: 804, y: 100, width: CARD_WIDTH, height: 120 });
  });

  it('is in view, also when the top of a long post is not', () => {
    const [one] = placeCards([card('a', { y: -500, height: 900 })], STAGE);
    expect(one?.box.y).toBe(4);
    const [low] = placeCards([card('a', { y: 740 })], STAGE);
    expect((low?.box.y ?? 0) + 120).toBe(796);
  });

  it('is nowhere while hardly anything of the post is in view', () => {
    expect(placeCards([card('a', { y: 780 }), card('b', { y: -190 })], STAGE)).toEqual([]);
    expect(placeCards([card('a', { y: 900 })], STAGE)).toEqual([]);
  });

  it('is one below the other, where posts are lower than cards', () => {
    const cards = [card('a', { y: 100, height: 80 }), card('b', { y: 180, height: 80 })];
    const [a, b] = placeCards(cards, STAGE);
    expect([a?.box.y, b?.box.y]).toEqual([100, 220]);
  });

  it('leaves a mark for what counts less, when there are too many', () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map((id, index) =>
      card(id, { y: index * 60, height: 60 }),
    );
    const forms = formsOf(cards);
    expect(forms.a).toBe('card');
    expect(forms.e).toBe('mark');
  });

  it('is only a mark on the edge of the post in a narrow window, until the person opens it', () => {
    const narrow = { width: 820, height: 800 };
    const [mark] = placeCards([card('a', { y: 100 })], narrow);
    expect(mark).toMatchObject({ form: 'mark', box: { ...MARK, y: 100 } });
    const [open] = placeCards([card('a', { y: 100 }, { unfolded: true })], narrow);
    expect(open).toMatchObject({ form: 'card', folds: true });
    expect((open?.box.x ?? 0) + CARD_WIDTH).toBeLessThanOrEqual(816);
  });

  it('has one card in the corner, which the others make room for', () => {
    const corner = card('own', null);
    const placed = placeCards([corner, card('a', { y: 640 })], STAGE);
    expect(placed.map(({ id, form }) => [id, form])).toEqual([
      ['own', 'card'],
      ['a', 'card'],
    ]);
    expect(placed[0]?.box).toEqual({ x: 892, y: 676, width: CARD_WIDTH, height: 120 });
    expect(placed[1]?.box.y).toBe(556);
    expect(formsOf([corner], { width: 700, height: 800 })).toEqual({ own: 'mark' });
  });

  it('never leaves the stage or lies over another one', () => {
    // Not random, so that a failure comes again.
    let seed = 7;
    const next = (most: number) => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed % most;
    };
    for (let round = 0; round < 2_000; round += 1) {
      const stage = { width: 300 + next(1_400), height: 200 + next(900) };
      const cards = Array.from({ length: next(8) }, (_, index) =>
        card(
          String(index),
          index === 0 && next(2) === 0
            ? null
            : { x: next(500) - 100, y: next(1_400) - 300, width: next(700), height: next(600) },
          { height: 60 + next(500), unfolded: next(5) === 0 },
        ),
      );
      const placed = placeCards(cards, stage);
      expect(new Set(placed.map(({ id }) => id)).size).toBe(placed.length);
      for (const [index, { box }] of placed.entries()) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(stage.width);
        expect(box.y + box.height).toBeLessThanOrEqual(stage.height);
        expect(placed.slice(index + 1).some((other) => overlap(other.box, box))).toBe(false);
      }
    }
  });
});

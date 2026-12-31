import type { Display, Rectangle } from 'electron';
import { expect, it } from 'vitest';
import { placeWindow } from './window-place.ts';

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
/** A laptop with a menu bar and a dock, and maybe a large screen to the right of it. */
const LAPTOP = box(0, 30, 1440, 790);
const LARGE = box(1440, 0, 2560, 1400);
const screens = (...areas: Rectangle[]) => {
  const display = (workArea: Rectangle | undefined) => ({ workArea }) as Display;
  return {
    getPrimaryDisplay: () => display(areas[0]),
    getDisplayMatching: ({ x }: Rectangle) =>
      display(areas.find((area) => x >= area.x - 20 && x < area.x + area.width) ?? areas[0]),
  };
};

it('opens a window in its usual size, where the system wants it', () => {
  expect(placeWindow({}, screens(LARGE))).toEqual({ width: 1280, height: 860 });
  expect(placeWindow({ width: 420, height: 360 }, screens(LAPTOP))).toEqual({
    width: 420,
    height: 360,
  });
});

it('opens none that is larger than the screen, and shows all of it', () => {
  expect(placeWindow({}, screens(LAPTOP))).toEqual(box(80, 30, 1280, 790));
  expect(placeWindow({}, screens(box(0, 25, 1024, 684)))).toEqual(box(0, 25, 1024, 684));
  expect(placeWindow({ width: 5000, height: 300 }, screens(LAPTOP))).toEqual(
    box(0, 275, 1440, 300),
  );
});

it('opens a window where it was, also when a part of it was out of sight', () => {
  for (const was of [box(100, 60, 900, 600), box(-200, 60, 900, 600), box(1500, 40, 2000, 1300)]) {
    expect(placeWindow(was, screens(LAPTOP, LARGE))).toEqual(was);
  }
});

it('leaves a window alone that Windows put at the edges of the screen', () => {
  const half = box(-7, 0, 734, 859);
  expect(placeWindow(half, screens(box(0, 0, 1440, 852)))).toEqual(half);
});

it('cuts a window that is from a larger screen, only where it has to', () => {
  expect(placeWindow(box(100, 40, 1300, 1200), screens(LAPTOP))).toEqual(box(100, 30, 1300, 790));
  expect(placeWindow(box(20, 40, 2000, 700), screens(LAPTOP))).toEqual(box(0, 40, 1440, 700));
});

it('opens a window in the middle when its screen is gone', () => {
  expect(placeWindow(box(1500, 40, 900, 600), screens(LAPTOP))).toEqual({
    width: 900,
    height: 600,
  });
  expect(placeWindow(box(1500, 40, 2000, 1300), screens(LAPTOP))).toEqual(LAPTOP);
});

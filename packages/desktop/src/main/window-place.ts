import type { Rectangle, Screen } from 'electron';

/** What a window opens with. Without a place, the system chooses one. */
type Place = Pick<Rectangle, 'width' | 'height'> & Partial<Pick<Rectangle, 'x' | 'y'>>;

/**
 * Windows counts a few pixels around a window that nobody sees. So one that ends at the edges of the
 * screen may be a little larger than the screen, and is as it should be.
 */
const UNSEEN = 16;

/**
 * Where a window opens: where it was, if that part of a screen is still there, and never larger than
 * the screen. A Mac cuts what is larger, but may come back to the size that it was asked for first
 * after a page has filled the screen, and then a part of the window is out of sight.
 */
export function placeWindow(
  { x, y, width = 1280, height = 860 }: Partial<Rectangle>,
  screen: Pick<Screen, 'getDisplayMatching' | 'getPrimaryDisplay'>,
): Place {
  if (x !== undefined && y !== undefined) {
    const { workArea: area } = screen.getDisplayMatching({ x, y, width, height });
    const isVisible =
      x < area.x + area.width - 60 &&
      x + width > area.x + 60 &&
      y >= area.y - 10 &&
      y < area.y + area.height - 60;
    if (isVisible) {
      const isWide = width > area.width + UNSEEN;
      const isHigh = height > area.height + UNSEEN;
      return {
        ...(isWide ? { x: area.x, width: area.width } : { x, width }),
        ...(isHigh ? { y: area.y, height: area.height } : { y, height }),
      };
    }
  }
  const { workArea: area } = screen.getPrimaryDisplay();
  if (width <= area.width && height <= area.height) return { width, height };
  // The system would count what is under a dock or a menu bar.
  const size = { width: Math.min(width, area.width), height: Math.min(height, area.height) };
  return {
    x: area.x + Math.round((area.width - size.width) / 2),
    y: area.y + Math.round((area.height - size.height) / 2),
    ...size,
  };
}

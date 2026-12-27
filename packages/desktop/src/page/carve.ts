import type { EntryRule } from '@bendyline/gloren';
import { elementOf } from './entries.ts';

const MARK = 'data-gloren-cut';
const ROOM_MARK = 'data-gloren-room';
/** So that its text does not touch the edge. */
const ROOM = 12;
const PICTURES_MS = 1_500;

/**
 * Everything around the entry stays, for its styles and its background, but takes no room and
 * puts the entry nowhere. Everything else goes. Only marks are set, so that the next entry can
 * be cut out of the same page.
 */
const STYLE = `
  [${MARK}="away"], [${MARK}="around"]::before, [${MARK}="around"]::after {
    display: none !important;
  }
  [${MARK}="around"], [${MARK}="entry"] {
    margin: 0 !important; float: none !important; inset: auto !important;
    transform: none !important; translate: none !important; scale: none !important;
    opacity: 1 !important; animation: none !important; transition: none !important;
    visibility: visible !important; list-style: none !important;
  }
  [${MARK}="around"] {
    position: static !important; padding: 0 !important; border: 0 !important;
    width: auto !important; min-width: 0 !important; max-width: none !important;
    height: auto !important; min-height: 0 !important; max-height: none !important;
    overflow: visible !important; columns: auto !important; contain: none !important;
    content-visibility: visible !important; clip-path: none !important; filter: none !important;
  }
  [${MARK}="around"]:not(table, thead, tbody, tfoot, tr, td, th) { display: block !important; }
  table[${MARK}="around"], td[${MARK}="around"] { width: 100% !important; }
  [${MARK}="around"][${ROOM_MARK}] { padding: ${ROOM}px !important; }
  [${MARK}="entry"] {
    position: relative !important; width: auto !important; max-width: 100% !important;
  }`;

/** This file is handed to the page for each entry, and its style only has to be there once. */
const world = globalThis as { glorenCutStyle?: CSSStyleSheet };

export interface Carved {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Leave only one entry on the page, and say where it is then. Never on a page that somebody uses. */
export async function carve(rule: EntryRule, id: string): Promise<Carved | null> {
  if (!world.glorenCutStyle) {
    world.glorenCutStyle = new CSSStyleSheet();
    world.glorenCutStyle.replaceSync(STYLE);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, world.glorenCutStyle];
  }
  for (const element of document.querySelectorAll(`[${MARK}]`)) {
    element.removeAttribute(MARK);
    element.removeAttribute(ROOM_MARK);
  }
  const item = elementOf(rule, id);
  if (!item) return null;
  const parts = [item];
  if (hasNext(rule) && item.nextElementSibling) parts.push(item.nextElementSibling);

  for (const part of parts) part.setAttribute(MARK, 'entry');
  for (let inner = item; inner.parentElement; inner = inner.parentElement) {
    for (const beside of inner.parentElement.children) {
      if (beside !== inner && !beside.hasAttribute(MARK)) beside.setAttribute(MARK, 'away');
    }
    inner.parentElement.setAttribute(MARK, 'around');
  }
  // Inside as much as possible, for the background is that of the page there. Rows take no padding.
  const near = item.parentElement?.closest(':not(table, thead, tbody, tfoot, tr)');
  near?.setAttribute(ROOM_MARK, '');
  scrollTo(0, 0);
  await pictures(parts);

  const boxes = parts.map((part) => part.getBoundingClientRect());
  const x = Math.max(0, Math.min(...boxes.map(({ left }) => left)) - ROOM);
  const y = Math.max(0, Math.min(...boxes.map(({ top }) => top)) - ROOM);
  return {
    x,
    y,
    width: Math.max(...boxes.map(({ right }) => right)) + ROOM - x,
    height: Math.max(...boxes.map(({ bottom }) => bottom)) + ROOM - y,
  };
}

/** Whether a part of an entry is in the element after it. */
const hasNext = ({ id, fields }: EntryRule): boolean =>
  [id, ...Object.values(fields)]
    .flat()
    .some((place) => typeof place !== 'string' && place.from === 'next');

/** Many pictures only load once they are in sight, and this entry may just have come there. */
async function pictures(parts: readonly Element[]): Promise<void> {
  const loading = parts
    .flatMap((part) => [...part.querySelectorAll('img')])
    .map((picture) => {
      picture.loading = 'eager';
      return picture.decode().catch(() => {});
    });
  const late = new Promise((done) => setTimeout(done, PICTURES_MS));
  await Promise.race([Promise.all([...loading, document.fonts.ready]), late]);
  // Drawn, and not only there.
  for (let frame = 0; frame < 2; frame += 1) {
    await Promise.race([new Promise((done) => requestAnimationFrame(done)), late]);
  }
}

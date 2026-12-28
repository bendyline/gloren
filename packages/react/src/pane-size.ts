import type { Settings } from '@bendyline/gloren';

export type PaneSize = Pick<Settings, 'paneWidth' | 'paneCollapsed'>;

/** The pane as a toolbar: one icon wide. */
export const TOOLBAR_WIDTH = 52;
/** Narrower than this, titles say nothing. */
export const NARROWEST = 160;
const WIDEST = 480;
/** Dragged below this, the pane becomes a toolbar. Less than the narrowest, so that it takes a firm pull. */
export const COLLAPSE_BELOW = 130;
const KEY_STEP = 16;

/** The page needs the larger part of the window. */
export const widest = (windowWidth: number): number =>
  Math.max(NARROWEST, Math.min(WIDEST, Math.round(windowWidth * 0.4)));

const fit = (width: number, windowWidth: number) =>
  Math.round(Math.min(widest(windowWidth), Math.max(NARROWEST, width)));

/**
 * The size while its edge is dragged to `wanted`. A collapsed pane keeps the width from
 * `before` the drag, and not the narrowest that it went through on the way.
 */
export function draggedTo(wanted: number, before: PaneSize, windowWidth: number): PaneSize {
  return wanted < COLLAPSE_BELOW
    ? { paneWidth: before.paneWidth, paneCollapsed: true }
    : { paneWidth: fit(wanted, windowWidth), paneCollapsed: false };
}

/** The size after a key on the edge, or null when the key means nothing there. */
export function afterKey(key: string, size: PaneSize, windowWidth: number): PaneSize | null {
  const { paneWidth, paneCollapsed } = size;
  if (key === 'Enter') return { paneWidth, paneCollapsed: !paneCollapsed };
  if (key === 'ArrowRight') {
    return paneCollapsed
      ? { paneWidth, paneCollapsed: false }
      : { paneWidth: fit(paneWidth + KEY_STEP, windowWidth), paneCollapsed };
  }
  if (key === 'ArrowLeft') {
    return paneWidth <= NARROWEST
      ? { paneWidth, paneCollapsed: true }
      : { paneWidth: fit(paneWidth - KEY_STEP, windowWidth), paneCollapsed };
  }
  return null;
}

// The toolbox, and the notebook in its place

/** As wide as the buttons above it on Windows, so that the address can end where the page does. */
export const TOOLBOX_NARROWEST = 312;
const TOOLBOX_WIDEST = 640;
/** What a double click on its edge goes back to. */
export const TOOLBOX_USUAL = 340;

export const toolboxWidest = (windowWidth: number): number =>
  Math.max(TOOLBOX_NARROWEST, Math.min(TOOLBOX_WIDEST, Math.round(windowWidth * 0.4)));

/** It does not collapse: there is a button to close it. */
export const fitToolbox = (width: number, windowWidth: number): number =>
  Math.round(Math.min(toolboxWidest(windowWidth), Math.max(TOOLBOX_NARROWEST, width)));

export function toolboxAfterKey(key: string, width: number, windowWidth: number): number | null {
  if (key === 'ArrowLeft') return fitToolbox(width + KEY_STEP, windowWidth);
  if (key === 'ArrowRight') return fitToolbox(width - KEY_STEP, windowWidth);
  return key === 'Enter' ? TOOLBOX_USUAL : null;
}

import type { Command } from '@bendyline/gloren';

interface Input {
  readonly type: string;
  readonly key: string;
  readonly control: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly isAutoRepeat: boolean;
}

/**
 * The few shortcuts that no page may take, as in Chrome: otherwise a page could
 * keep the person from closing or leaving it. All others go to the page first,
 * so that a web app can have its own Ctrl+F, and are in the menu.
 */
export function reservedCommand(input: Input, platform: string): Command | null {
  if (input.type !== 'keyDown' || input.alt) return null;
  const key = input.key.toLowerCase();
  if (key === 'tab' && input.control && !input.meta)
    return input.shift ? 'previous-tab' : 'next-tab';
  const main = platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
  if (!main || input.isAutoRepeat) return null;
  if (key === 't') return input.shift ? 'reopen-tab' : 'new-tab';
  if (key === 'n') return input.shift ? 'new-private-window' : 'new-window';
  if (key === 'w') return input.shift ? 'close-window' : 'close-tab';
  return null;
}

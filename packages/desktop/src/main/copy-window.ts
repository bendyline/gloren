import { isWebUrl } from '@bendyline/gloren';
import { BrowserWindow, screen } from 'electron';
import { COPY_PREFERENCES, type OpenCopy, copySession } from './copy-session.ts';
import { INLINE_FILES } from './mhtml.ts';
import { placeWindow } from './window-place.ts';

const GESTURE_MS = 2_000;

const windows = new Map<number, BrowserWindow>();

/** Show a page as it was, in a window that says so. Its links open in the browser. */
export function showCopy(id: number, copy: OpenCopy, openUrl: (url: string) => void): void {
  const open = windows.get(id);
  if (open) {
    open.focus();
    return;
  }

  const when = new Date(copy.at).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });
  const window = new BrowserWindow({
    ...placeWindow({ width: 1200 }, screen),
    title: `Kept on ${when}: ${copy.title || copy.url}`,
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      ...COPY_PREFERENCES,
      session: copySession(`copy-${id}`, () => copy),
    },
  });
  window.show();
  windows.set(id, window);
  window.once('closed', () => windows.delete(id));
  // Its shortcuts would act on another window.
  window.removeMenu();
  window.on('page-title-updated', (event) => event.preventDefault());

  const { webContents: contents } = window;
  let gestureAt = 0;
  contents.on('input-event', (_event, { type }) => {
    if (type === 'mouseDown' || type === 'rawKeyDown') gestureAt = Date.now();
  });
  contents.on('before-input-event', (event, { type, key, control, meta }) => {
    if (type !== 'keyDown') return;
    if (key === 'Escape' || ((control || meta) && key.toLowerCase() === 'w')) {
      event.preventDefault();
      window.close();
    }
  });
  const follow = (url: string) => {
    if (isWebUrl(url) && Date.now() - gestureAt < GESTURE_MS) openUrl(url);
  };
  contents.on('will-frame-navigate', (event) => {
    if (event.url.startsWith(INLINE_FILES)) return;
    event.preventDefault();
    if (event.url.split('#', 1)[0] !== copy.url) follow(event.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    follow(url);
    return { action: 'deny' };
  });
  contents.loadURL(copy.url).catch(() => {});
}

import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { WindowState } from '@bendyline/gloren';
import { type ElectronApplication, type Page, _electron, expect } from '@playwright/test';

// Outside Electron, the `electron` package exports the path to its executable.
const executablePath = createRequire(import.meta.url)('electron') as string;
const desktopRoot = resolve(import.meta.dirname, '..');
/**
 * Whether to keep the windows out of the way of whoever works here: nobody sees them, and they never
 * take the keyboard. CI has nobody to disturb, so it tests them as people have them, and so does
 * `GLOREN_SHOW=1` anywhere.
 */
const isQuiet = process.platform === 'win32' && !process.env.CI && process.env.GLOREN_SHOW !== '1';
const quiet = isQuiet ? ['-r', join(import.meta.dirname, 'quiet.cjs')] : [];

export interface Gloren {
  readonly app: ElectronApplication;
  /** The interface of the first window. */
  readonly ui: Page;
  readonly folder: string;
  state(): Promise<WindowState>;
  /** Type into the address bar and go, as a person does. */
  go(text: string): Promise<void>;
  /** Open a tab of the settings. */
  settings(tab: 'General' | 'AI' | 'Prompts' | 'Notebook' | 'Versions' | 'Privacy'): Promise<void>;
  /**
   * Press a key with Ctrl, or Cmd on a Mac, in the page at this address or in the interface. Keys
   * that Playwright presses go straight into a page, past the shortcuts of the browser.
   */
  press(keyCode: string, modifiers: readonly 'shift'[], url?: string): Promise<void>;
  /** The latest web page at this address, once it is there. */
  page(url: string | RegExp | ((url: string) => boolean)): Promise<Page>;
  /** What the window looks like, page and interface together. */
  picture(path: string): Promise<void>;
  /** When the process is gone. */
  readonly gone: Promise<void>;
  /** Close it, and wait until the process is gone. Until then, a new one would leave again. */
  close(): Promise<void>;
}

export const newFolder = () => mkdtemp(join(tmpdir(), 'gloren-e2e-'));
export const removeFolder = (folder: string) =>
  rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

const isInterface = (page: Page) => page.url().startsWith('app://gloren/index.html');

export async function launch(
  folder: string,
  args: readonly string[] = [],
  env: Readonly<Record<string, string>> = {},
): Promise<Gloren> {
  const app = await _electron.launch({
    executablePath,
    // Follow the app, where Playwright would force the light theme.
    colorScheme: null,
    args: [...quiet, ...args, desktopRoot, `--user-data-dir=${join(folder, 'data')}`],
    // Never the Gezel or the notebook of whoever runs this.
    env: {
      ...(process.env as Record<string, string>),
      GEZEL_HOME: join(folder, 'gezel'),
      GLOREN_HOME: join(folder, 'gloren'),
      ...env,
    },
  });
  let isGone = false;
  const gone = new Promise<void>((done) => {
    app.process().once('exit', () => {
      isGone = true;
      done();
    });
  });
  // Downloads must not end up among the person's own.
  await app.evaluate(({ app: electron }, path) => electron.setPath('downloads', path), folder);
  await expect.poll(() => app.windows().some(isInterface)).toBe(true);
  const ui = app.windows().find(isInterface) as Page;
  await ui.getByRole('tab').first().waitFor();
  /** Type into the address bar and go. */
  const go = async (text: string) => {
    const address = ui.getByRole('combobox', { name: 'Address and search' });
    await address.click();
    await address.fill(text);
    await address.press('Enter');
  };

  return {
    app,
    ui,
    folder,
    gone,
    async close() {
      if (!isGone) await app.close();
      await gone;
    },
    state: () => ui.evaluate(() => Reflect.get(window, 'glorenHost').getWindow()),
    go,
    async settings(tab) {
      await go('gloren://settings');
      await ui
        .getByRole('tablist', { name: 'Settings', exact: true })
        .getByRole('tab', { name: tab, exact: true })
        .click();
    },
    press: (keyCode, modifiers, url = ui.url()) =>
      app.evaluate(
        ({ webContents, Menu }, { url, keyCode, modifiers, isInterface, isQuiet }) => {
          const target = webContents.getAllWebContents().findLast((one) => one.getURL() === url);
          const isMac = process.platform === 'darwin';
          let isTaken = false;
          target?.once('before-input-event', (event) => {
            isTaken = event.defaultPrevented;
          });
          target?.focus();
          for (const type of ['keyDown', 'keyUp'] as const) {
            const main = isMac ? 'meta' : 'control';
            target?.sendInputEvent({ type, keyCode, modifiers: [main, ...modifiers] });
          }
          if (!(isMac || isQuiet) || !isInterface || isTaken) return;
          // The menu bar of a Mac only hears keys that come from the system, and elsewhere the menu
          // only hears those of the window in front, which a quiet one never is. So choose its item.
          const shortcut = ['CmdOrCtrl', ...modifiers.map(() => 'Shift'), keyCode].join('+');
          const item = Menu.getApplicationMenu()
            ?.items.flatMap(({ submenu }) => submenu?.items ?? [])
            .find(({ accelerator }) => accelerator === shortcut);
          if (!item) throw new Error(`Nothing in the menu has ${shortcut}`);
          item.click();
        },
        { url, keyCode, modifiers, isInterface: url === ui.url(), isQuiet },
      ),
    async page(url) {
      const fits = (page: Page) => {
        if (typeof url === 'function') return url(page.url());
        return typeof url === 'string' ? page.url() === url : url.test(page.url());
      };
      await expect.poll(() => app.windows().some(fits), { timeout: 20_000 }).toBe(true);
      const page = app.windows().findLast(fits) as Page;
      await page.waitForLoadState('domcontentloaded');
      return page;
    },
    async picture(path) {
      const data = await app.evaluate(async ({ BaseWindow, desktopCapturer }) => {
        // Not the hidden one that checks pages.
        const window = BaseWindow.getAllWindows().find((one) => one.isVisible());
        const id = window?.getMediaSourceId();
        const { width = 1280, height = 860 } = window?.getBounds() ?? {};
        const sources = await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width, height },
        });
        return sources
          .find((source) => source.id === id)
          ?.thumbnail.toPNG()
          .toString('base64');
      });
      const { writeFile } = await import('node:fs/promises');
      if (!data) throw new Error('The window is not on the screen');
      await writeFile(path, Buffer.from(data, 'base64'));
    },
  };
}

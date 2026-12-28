import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page, startSite } from './site.ts';

// They share one profile and build on each other, so after a failure the rest says nothing.
test.describe.configure({ mode: 'serial' });

let site: Site;
let folder: string;
let gloren: Gloren;

const button = (name: string) => gloren.ui.getByRole('button', { name, exact: true });
const tab = (name: string) => gloren.ui.getByRole('tab', { name, exact: true });
/** The tabs of the first window. A pinned one has a star. */
const tabs = async () =>
  (await gloren.state()).tabs.map(({ title, pinned }) => (pinned ? `${title}*` : title));
const isLoaded = async (title: string) =>
  (await gloren.state()).tabs.find((one) => one.title === title)?.load === 'idle' &&
  gloren.app.windows().some((one) => one.url() === `${site.url}/${title}`);
const open = async (path: string, title: string) => {
  await button('New tab').click();
  await gloren.go(`${site.host}${path}`);
  await expect(tab(title)).toBeVisible();
};

/** What the next run would open: the addresses in each window. */
function saved(): string[][] {
  const database = new DatabaseSync(join(folder, 'data', 'profiles', 'default', 'gloren.sqlite'), {
    readOnly: true,
  });
  const row = database.prepare("SELECT value FROM facts WHERE key = 'windows'").get();
  database.close();
  const windows: {
    tabs: { internal: string | null; entries: { url: string }[]; index: number }[];
  }[] = JSON.parse(String(row?.value ?? '[]'));
  return windows.map((window) =>
    window.tabs.map(
      ({ internal, entries, index }) =>
        internal ?? new URL(entries[index]?.url ?? 'about:blank').pathname,
    ),
  );
}

const visibleWindows = () =>
  gloren.app.evaluate(
    ({ BaseWindow }) => BaseWindow.getAllWindows().filter((one) => one.isVisible()).length,
  );
/** Close the window that was opened first with its own button. Playwright would quit the app. */
const closeFirstWindow = () =>
  gloren.app.evaluate(({ BaseWindow }) => {
    BaseWindow.getAllWindows()
      .filter((one) => one.isVisible())
      .sort((one, other) => one.id - other.id)[0]
      ?.close();
  });

test.beforeAll(async () => {
  site = await startSite();
  for (const name of ['A', 'B', 'C']) site.set(`/${name}`, page(name, name));
  folder = await newFolder();
  gloren = await launch(folder);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

test('closing the window keeps its tabs, whether their pages were loaded or not', async () => {
  await gloren.go(`${site.host}/A`);
  await expect(tab('A')).toBeVisible();
  await button('Pin this page').click();
  await open('/B', 'B');
  await button('Pin this page').click();
  await open('/C', 'C');
  await expect.poll(tabs).toEqual(['A*', 'B*', 'C']);

  // After a start, only the page in front is loaded, and then those that the person goes to.
  await gloren.close();
  gloren = await launch(folder);
  await tab('A').click();
  await expect.poll(() => isLoaded('A')).toBe(true);
  await expect.poll(() => isLoaded('C')).toBe(true);
  expect(await isLoaded('B')).toBe(false);

  await closeFirstWindow();
  // On a Mac, Gloren stays open without a window.
  if (process.platform === 'darwin') {
    await expect.poll(visibleWindows).toBe(0);
    await gloren.close();
  }
  await gloren.gone;
  expect(saved()).toEqual([['/A', '/B', '/C']]);
  gloren = await launch(folder);
  await expect.poll(tabs).toEqual(['A*', 'B*', 'C']);
  await expect(tab('A')).toHaveAttribute('aria-selected', 'true');
});

test('when a page asks to stay, what is left in the window is kept', async () => {
  await open('/unload', 'Unload');
  const asking = await gloren.page(`${site.url}/unload`);
  // Otherwise Playwright answers in place of the person.
  asking.on('dialog', () => {});
  await asking.locator('textarea').fill('unsaved');
  await gloren.app.evaluate(({ dialog }) => {
    const answers = [1];
    Object.assign(dialog, { showMessageBoxSync: () => answers.shift() ?? 0 });
  });
  await expect.poll(saved).toEqual([['/A', '/B', '/C', '/unload']]);

  await closeFirstWindow();
  // A was loaded, so it closed before the other page asked.
  await expect.poll(tabs).toEqual(['B*', 'C', 'Unload']);
  await expect.poll(saved).toEqual([['/B', '/C', '/unload']]);
});

test('a window that closes before the last one does not come back', async () => {
  await gloren.press('N', []);
  await expect.poll(visibleWindows).toBe(2);
  await expect.poll(saved).toEqual([['/B', '/C', '/unload'], ['newtab']]);
  await closeFirstWindow();
  await expect.poll(visibleWindows).toBe(1);
  await expect.poll(saved).toEqual([['newtab']]);
});

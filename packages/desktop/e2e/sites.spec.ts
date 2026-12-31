import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, startSite } from './site.ts';

let site: Site;
let folder: string;
let gloren: Gloren;

test.beforeAll(async () => {
  site = await startSite();
  folder = await newFolder();
  gloren = await launch(folder);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

const open = async (path: string): Promise<Page> => {
  await gloren.ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await gloren.go(`${site.host}${path}`);
  await expect
    .poll(async () => {
      const { tabs, activeId } = await gloren.state();
      return tabs.find(({ id }) => id === activeId);
    })
    // The address alone is there as soon as it is typed.
    .toMatchObject({ url: `${site.url}${path}`, load: 'idle' });
  return gloren.page(`${site.url}${path}`);
};
const count = async () => (await gloren.state()).tabs.length;

test('a pop-up can sign in and tell the page that opened it', async () => {
  const page = await open('/opener');
  await page.click('button');
  const popup = await gloren.page(`${site.url}/popup`);
  // A window of its own, which says whose it is.
  const isPopup = (one: Page) => one.url().startsWith('app://gloren/index') && one !== gloren.ui;
  await expect.poll(() => gloren.app.windows().some(isPopup)).toBe(true);
  const frame = gloren.app.windows().find(isPopup) as Page;
  await expect(frame.getByRole('button', { name: /127\.0\.0\.1/ })).toBeVisible();
  // It closes itself, which may be before Playwright is done with the click.
  await popup.click('button').catch(() => {});
  await expect(page.locator('output')).toHaveText('signed in');
  await expect.poll(() => gloren.app.windows().some(isPopup)).toBe(false);
});

test('a page cannot open windows by itself, unless it may', async () => {
  await open('/pushy');
  const before = await count();
  const bar = gloren.ui.getByRole('region', { name: 'Question from this page' });
  await expect(bar).toContainText('tried to open a window by itself');
  expect(await count()).toBe(before);
  await bar.getByRole('button', { name: 'Allow' }).click();
  await expect.poll(count).toBe(before + 1);
});

test('asks before a page gets a permission, and remembers the answer', async () => {
  const page = await open('/article');
  const ask = () => page.evaluate(() => Notification.requestPermission());
  const bar = gloren.ui.getByRole('region', { name: 'Question from this page' });

  let answer = ask();
  await expect(bar).toContainText('wants to show notifications');
  await bar.getByRole('button', { name: 'Not now' }).click();
  expect(await answer).not.toBe('granted');

  answer = ask();
  await bar.getByRole('button', { name: 'Allow' }).click();
  expect(await answer).toBe('granted');
  expect(await page.evaluate(() => Notification.permission)).toBe('granted');
  expect(await ask()).toBe('granted');
  // Never without asking, and never at all.
  expect(await page.evaluate(() => 'usb' in navigator)).toBe(true);
  expect(
    await page.evaluate(async () =>
      navigator.mediaDevices.getDisplayMedia().then(
        () => 'shared',
        (error: Error) => error.name,
      ),
    ),
  ).not.toBe('shared');
});

test('signs in where a server asks for a name and a password', async () => {
  await gloren.ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await gloren.go(`${site.host}/secret`);
  const form = gloren.ui.getByRole('form', { name: 'Sign in' });
  await expect(form).toContainText('Lighthouse');
  await form.getByRole('textbox', { name: 'User name' }).fill('mara');
  await form.getByRole('textbox', { name: 'Password' }).fill('dusk');
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect((await gloren.page(`${site.url}/secret`)).locator('h1')).toHaveText('Welcome, Mara');
});

test('downloads files without writing over any', async () => {
  const page = await open('/');
  await page.click('#file');
  const names = async (): Promise<string[]> =>
    (await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').getDownloads())).map(
      ({ name, state }: { name: string; state: string }) => `${name} ${state}`,
    );
  await expect.poll(names).toEqual(['report.txt done']);
  const before = await count();
  // A tab that was only opened for the download goes away again.
  await page.click('#file-blank');
  await expect.poll(names).toEqual(['report (1).txt done', 'report.txt done']);
  await expect.poll(count).toBe(before);
  expect(await readFile(join(folder, 'report (1).txt'), 'utf8')).toBe('the report');

  // Typed into a new tab, it leaves the new tab as it was.
  await gloren.ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await gloren.go(`${site.host}/file`);
  await expect.poll(names).toContain('report (2).txt done');
  await expect
    .poll(async () => (await gloren.state()).tabs.at(-1))
    .toMatchObject({ internal: 'newtab', canGoForward: false });

  await gloren.ui.getByRole('button', { name: 'Downloads', exact: true }).click();
  await expect(gloren.ui.getByText('report (1).txt')).toBeVisible();
});

test('asks before a link opens another program', async () => {
  const opened = () =>
    gloren.app.evaluate(() => (Reflect.get(globalThis, 'opened') as string[]) ?? []);
  await gloren.app.evaluate(({ shell }) => {
    const urls: string[] = [];
    Object.assign(globalThis, { opened: urls });
    Object.assign(shell, { openExternal: async (url: string) => void urls.push(url) });
  });
  const page = await open('/');
  await page.click('#mail');
  const bar = gloren.ui.getByRole('region', { name: 'Question from this page' });
  await expect(bar).toContainText('mailto:someone@example.com');
  expect(await opened()).toEqual([]);
  await bar.getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(opened).toEqual(['mailto:someone@example.com']);
});

test('a page that would lose text can ask to stay', async () => {
  const page = await open('/unload');
  // Otherwise Playwright answers in place of the person.
  page.on('dialog', () => {});
  await page.locator('textarea').fill('unsaved');
  await gloren.app.evaluate(({ dialog }) => {
    const answers = [1, 0];
    Object.assign(dialog, { showMessageBoxSync: () => answers.shift() ?? 0 });
  });
  const before = await count();
  await gloren.press('W', []);
  await gloren.ui.waitForTimeout(300);
  expect(await count()).toBe(before);
  await gloren.press('W', []);
  await expect.poll(count).toBe(before - 1);
});

test('a page may take Ctrl+F, but not Ctrl+W', async () => {
  const page = await open('/greedy');
  await gloren.press('F', [], page.url());
  await expect(page.locator('output')).toContainText('f');
  await expect(gloren.ui.getByRole('textbox', { name: 'Find in page' })).toHaveCount(0);
  const before = await count();
  await gloren.press('W', [], page.url());
  await expect.poll(count).toBe(before - 1);
});

test('a page can fill the screen, and gives it back', async () => {
  const page = await open('/film');
  /** What the interface keeps for itself. */
  const room = async () => {
    const sizeOf = (one: Page) => one.evaluate(() => [innerWidth, innerHeight] as const);
    const [[width, height], [pageWidth, pageHeight]] = [
      await sizeOf(gloren.ui),
      await sizeOf(page),
    ];
    return [width - pageWidth, height - pageHeight];
  };
  const window = () =>
    gloren.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isFullScreen());
  await gloren.app.evaluate(({ BaseWindow }) => {
    const [window] = BaseWindow.getAllWindows();
    window?.setSize(900, 600);
    window?.once('enter-full-screen', () => Reflect.set(globalThis, 'isThere', true));
  });
  const windowSize = () =>
    gloren.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getSize());
  await expect.poll(windowSize).toEqual([900, 600]);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(700);
  const before = await room();
  expect(Math.min(...before)).toBeGreaterThan(0);
  await page.click('h1');
  await expect.poll(window).toBe(true);
  // A Mac takes its time to get there, and until then it does not go back.
  if (process.platform === 'darwin') {
    await expect
      .poll(() => gloren.app.evaluate(() => Reflect.get(globalThis, 'isThere')))
      .toBe(true);
  }
  // The window may be large before the page hears that it fills the screen. Until then, the page
  // cannot give it back.
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await expect.poll(room).toEqual([0, 0]);
  // Without an answer, for which a page that is not drawn would wait forever.
  await page.evaluate(() => void document.exitFullscreen());
  await expect.poll(window).toBe(false);
  await expect.poll(room).toEqual(before);
  // A Mac makes the window as large as it was when it opened, at least after `setSize`.
  if (process.platform !== 'darwin') await expect.poll(windowSize).toEqual([900, 600]);
});

test('a page that crashes takes nothing else with it', async () => {
  // No other tab has this address.
  const page = await open('/storage');
  // Not `forcefullyCrashRenderer`: on Linux, the system may first write down all that was in the
  // memory of the process, and until then nobody hears that it is gone.
  await gloren.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((one) => one.getURL() === url);
    if (!contents) throw new Error(`No page at ${url}`);
    process.kill(contents.getOSProcessId(), 'SIGKILL');
  }, page.url());
  await expect(gloren.ui.getByRole('heading')).toHaveText('This page stopped working');
  await gloren.ui.getByRole('button', { name: 'Load it again' }).click();
  await expect(gloren.ui.getByRole('heading')).toHaveCount(0);
});

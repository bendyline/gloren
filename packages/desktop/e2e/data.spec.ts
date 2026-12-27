import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, startSite } from './site.ts';

let site: Site;
let folder: string;
let gloren: Gloren | null = null;

test.beforeEach(async () => {
  site = await startSite();
  folder = await newFolder();
});
test.afterEach(async () => {
  await gloren?.close();
  gloren = null;
  site.close();
  await removeFolder(folder);
});

const open = async (app: Gloren, path: string): Promise<Page> => {
  await app.go(`${site.host}${path}`);
  return app.page(`${site.url}${path}`);
};
/** Everything a site may keep, written or read back. */
const write = (page: Page) =>
  page.evaluate(async () => {
    localStorage.setItem('draft', 'hello');
    const database = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('notes', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('notes');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const change = database.transaction('notes', 'readwrite');
    change.objectStore('notes').put('dusk', 'first');
    await new Promise((done) => {
      change.oncomplete = done;
    });
    await (await caches.open('offline')).put('/kept', new Response('kept'));
    await navigator.serviceWorker.register('/worker.js');
    await navigator.serviceWorker.ready;
  });
const read = (page: Page) =>
  page.evaluate(async () => {
    const names = (await indexedDB.databases()).map(({ name }) => name);
    return {
      draft: localStorage.getItem('draft'),
      databases: names,
      cached: (await (await caches.match('/kept'))?.text()) ?? null,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    };
  });
const NOTHING = { draft: null, databases: [], cached: null, workers: 0 };
const ALL = { draft: 'hello', databases: ['notes'], cached: 'kept', workers: 1 };

test('keeps cookies, site data and tabs for the next run', async () => {
  gloren = await launch(folder);
  await expect((await open(gloren, '/cookies')).locator('pre')).toHaveText('none');
  await write(await open(gloren, '/storage'));
  await gloren.ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await open(gloren, '/article');
  await gloren.close();

  gloren = await launch(folder);
  await expect
    .poll(async () => (await gloren?.state())?.tabs.map(({ title }) => title))
    .toEqual(['Storage', 'Article']);
  // Only the tab in front has loaded.
  await gloren.page(`${site.url}/article`);
  expect(gloren.app.windows().some((page) => page.url().endsWith('/storage'))).toBe(false);

  await gloren.ui.getByRole('tab', { name: 'Storage' }).click();
  const storage = await gloren.page(`${site.url}/storage`);
  expect(await read(storage)).toEqual(ALL);
  expect(await storage.evaluate(async () => (await fetch('/from-worker')).text())).toBe(
    'hello from the worker',
  );
  // Back leads where it did before.
  await gloren.ui.getByRole('button', { name: 'Back' }).click();
  await expect((await gloren.page(`${site.url}/cookies`)).locator('pre')).toHaveText('user=mara');

  const profile = join(folder, 'data', 'profiles', 'default');
  expect(await readdir(profile)).toEqual(expect.arrayContaining(['gloren.sqlite', 'web']));
});

test('a private window shares nothing with the others, and forgets', async () => {
  gloren = await launch(folder);
  await open(gloren, '/cookies');
  await write(await open(gloren, '/storage'));

  const openPrivate = async (app: Gloren) => {
    const known = new Set(app.app.windows());
    await app.press('N', ['shift']);
    const isNew = (page: Page) => !known.has(page) && page.url().startsWith('app://gloren/index');
    await expect.poll(() => app.app.windows().some(isNew)).toBe(true);
    return app.app.windows().find(isNew) as Page;
  };
  const visit = async (ui: Page, path: string) => {
    const known = new Set(gloren?.app.windows());
    const address = ui.getByRole('combobox', { name: 'Address and search' });
    await address.fill(`${site.host}${path}`);
    await address.press('Enter');
    const isNew = (page: Page) => !known.has(page) && page.url() === `${site.url}${path}`;
    await expect.poll(() => gloren?.app.windows().some(isNew)).toBe(true);
    const page = gloren?.app.windows().find(isNew) as Page;
    await page.waitForLoadState();
    return page;
  };

  let hidden = await openPrivate(gloren);
  await expect(hidden.getByRole('heading')).toHaveText('Private window');
  await expect(hidden.getByRole('textbox', { name: /AI/ })).toHaveCount(0);
  await expect(hidden.getByRole('button', { name: /AI/ })).toHaveCount(0);
  const page = await visit(hidden, '/cookies');
  await expect(page.locator('pre')).toHaveText('none');
  await page.reload();
  await expect(page.locator('pre')).toHaveText('user=mara');
  await page.goto(`${site.url}/storage`);
  expect(await read(page)).toEqual(NOTHING);
  await write(page);
  await page.goto(`${site.url}/article`);

  // Closing the last private window forgets it all, and a new one starts empty.
  await gloren.press('W', ['shift'], page.url());
  await expect.poll(() => hidden.isClosed()).toBe(true);
  hidden = await openPrivate(gloren);
  const again = await visit(hidden, '/storage');
  expect(await read(again)).toEqual(NOTHING);

  const history = await gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').getHistory('', null),
  );
  expect(history.map(({ title }: { title: string }) => title)).toEqual(['Storage', 'Cookies']);
});

test('deletes browsing data when asked', async () => {
  gloren = await launch(folder);
  await open(gloren, '/cookies');
  await write(await open(gloren, '/storage'));
  await gloren.go('gloren://settings');
  const { ui } = gloren;
  await ui.getByRole('checkbox', { name: /Cookies and what sites saved/ }).check();
  await ui.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ui.getByText('Deleted.')).toBeVisible();

  await ui.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(ui.getByText('Pages you visit often will be here.')).toBeVisible();
  await expect((await open(gloren, '/cookies')).locator('pre')).toHaveText('none');
  await gloren.go(`${site.host}/storage?again`);
  expect(await read(await gloren.page(`${site.url}/storage?again`))).toEqual(NOTHING);
});

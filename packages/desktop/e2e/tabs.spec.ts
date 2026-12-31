import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page, startSite } from './site.ts';

// They share one window and build on each other, so after a failure the rest says nothing.
test.describe.configure({ mode: 'serial' });

let site: Site;
let folder: string;
let gloren: Gloren;

const PNG = /^data:image\/png;base64,/;
const DRAWN = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1H0z"/></svg>')}`;

const button = (name: string) => gloren.ui.getByRole('button', { name, exact: true });
const tab = (name: string | RegExp) => gloren.ui.getByRole('tab', { name, exact: true });
const iconOf = (name: string) => tab(name).locator('img');
const stateOf = async (title: string) =>
  (await gloren.state()).tabs.find((one) => one.title === title);
const open = async (path: string, title: string) => {
  await button('New tab').click();
  await gloren.go(`${site.host}${path}`);
  await expect.poll(async () => (await stateOf(title))?.load).toBe('idle');
};
const restart = async () => {
  await gloren.close();
  gloren = await launch(folder);
};

test.beforeAll(async () => {
  site = await startSite();
  site.set(
    '/feed',
    page(
      'Feed',
      `<button onclick="history.pushState(null, '', '/feed/mara'); document.title = 'Mara'">Mara</button>`,
      '<link rel="icon" href="/icon.png">',
    ),
  );
  site.set('/drawn', page('Drawn', 'Drawn', `<link rel="icon" href='${DRAWN}'>`));
  site.set(
    '/pictured',
    page('Pictured', 'Pictured', '<meta property="og:image" content="/icon.png?wide">'),
  );
  // Of such a page, Chromium does not even look for an icon.
  site.set(
    '/strict',
    page('Strict', 'Strict', '<meta name="twitter:image" content="/icon.png?x">'),
    {
      headers: { 'Content-Security-Policy': "default-src 'none'" },
    },
  );
  site.set('/plain', page('Plain', 'Plain'));
  folder = await newFolder();
  gloren = await launch(folder);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  await removeFolder(folder);
});

test('a page without an icon has the picture that it gives for itself', async () => {
  await open('/plain', 'Plain');
  await expect(iconOf('Plain')).toHaveCount(0);
  await open('/pictured', 'Pictured');
  await expect(iconOf('Pictured')).toHaveAttribute('src', PNG);
  await open('/strict', 'Strict');
  await expect(iconOf('Strict')).toHaveAttribute('src', PNG);
});

test('tabs have their icons at the next start, before their pages load', async () => {
  await open('/drawn', 'Drawn');
  await expect(iconOf('Drawn')).toHaveAttribute('src', DRAWN);
  await open('/feed', 'Feed');
  await expect(iconOf('Feed')).toHaveAttribute('src', PNG);
  await button('Pin this page').click();
  // The page changes its address by itself, and stays the same page.
  await (await gloren.page(`${site.url}/feed`)).click('button');
  await expect.poll(async () => (await stateOf('Mara'))?.icon ?? '').toMatch(PNG);
  await expect(iconOf('Feed')).toHaveAttribute('src', PNG);
  // The one in front loads at the start.
  await open('/next', 'Next');

  await restart();
  await expect(tab('Next')).toHaveAttribute('aria-selected', 'true');
  const asked = site.requests.length;
  // A pinned tab is at its own page again.
  await expect(iconOf('Feed')).toHaveAttribute('src', PNG);
  await expect(iconOf('Drawn')).toHaveAttribute('src', DRAWN);
  await expect(iconOf('Pictured')).toHaveAttribute('src', PNG);
  const paths = site.requests.slice(asked).map(({ path }) => path);
  expect(paths.filter((path) => /feed|drawn|pictured/.test(path))).toEqual([]);
});

test('the history has the icon of each page, also of one that only changed its address', async () => {
  const database = new DatabaseSync(join(folder, 'data', 'profiles', 'default', 'gloren.sqlite'), {
    readOnly: true,
  });
  const rows = database
    .prepare('SELECT title FROM pages JOIN icons ON icons.url = pages.icon_url ORDER BY title')
    .all();
  database.close();
  expect(rows.map(({ title }) => title)).toEqual(['Drawn', 'Feed', 'Mara', 'Pictured', 'Strict']);
});

const noticeOf = async (title: string | RegExp) =>
  (await gloren.state()).tabs.find((one) => one.title.match(title))?.notice;

test('a tab behind others says that its page asks something', async () => {
  await tab('Plain').click();
  await expect.poll(async () => (await stateOf('Plain'))?.load).toBe('idle');
  await tab('Next').click();
  await (await gloren.page(`${site.url}/plain`)).evaluate(() => void window.open('/next'));
  await expect(tab('Plain, waits for your answer')).toBeVisible();
  await tab('Plain, waits for your answer').click();
  // Now the question is there to see.
  await expect(tab('Plain')).toHaveAttribute('aria-selected', 'true');
  await button('Not now').click();
  await tab('Next').click();
  expect(await noticeOf('Plain')).toBeNull();
});

test('a tab shows how much is new, where its title does not', async () => {
  const edge = gloren.ui.getByRole('separator', { name: 'Width of the tabs' });
  const plain = await gloren.page(`${site.url}/plain`);
  const setTitle = (title: string) =>
    plain.evaluate((value) => {
      document.title = value;
    }, title);
  await setTitle('(3) Plain');
  await expect.poll(() => noticeOf(/Plain/)).toEqual({ kind: 'unread', count: 3 });
  const badge = tab('(3) Plain').locator('.gl-tab-notice');
  await expect(badge).toBeHidden();
  await edge.press('Enter');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('3');
  await edge.press('Enter');
  await setTitle('Plain');
  await expect(badge).toHaveCount(0);
});

test('a tab says what a check found, also at the next start, until the person is there', async () => {
  const changed = () => tab(/^Careers, changed today, /);
  const jobs = (...names: string[]) =>
    page('Careers', `<ul>${names.map((name) => `<li>${name} of the lamps</li>`).join('')}</ul>`);
  site.set('/careers', jobs('Keeper'));
  await open('/careers', 'Careers');
  const asHost = (call: string, ...given: unknown[]) =>
    gloren.ui.evaluate(([name, values]) => Reflect.get(window, 'glorenHost')[name](...values), [
      call,
      given,
    ] as const);
  const watch = async () => (await asHost('getWatches'))[0];
  await asHost('watchPage', { every: 24, notify: false });
  await expect.poll(async () => (await watch())?.checkedAt, { timeout: 30_000 }).toBeTruthy();
  await tab('Next').click();
  expect(await noticeOf('Careers')).toBeNull();

  site.set('/careers', jobs('Keeper', 'Diver'));
  await asHost('checkPage', `${site.url}/careers`);
  await expect(changed()).toBeVisible({ timeout: 30_000 });
  await restart();
  await expect(changed()).toBeVisible();
  await changed().click();
  await expect(tab('Careers')).toHaveAttribute('aria-selected', 'true');
  await tab('Next').click();
  expect(await noticeOf('Careers')).toBeNull();
});

test('a site keeps its last icon, and a picture never takes its place', async () => {
  const picture = '<meta property="og:image" content="/icon.png?wide">';
  site.set('/named', page('Named', 'Named', `<link rel="icon" href="/icon.png?own">${picture}`));
  await open('/named', 'Named');
  await expect(iconOf('Named')).toHaveAttribute('src', PNG);
  const own = (await iconOf('Named').getAttribute('src')) ?? '';

  // As X does while it loads, only that this one is not there.
  const named = await gloren.page(`${site.url}/named`);
  await named.evaluate(() => {
    document.querySelector('link')?.setAttribute('href', '/gone.png');
  });
  await expect.poll(() => site.requests.some(({ path }) => path === '/gone.png')).toBe(true);
  // Time enough to read the picture instead.
  await named.waitForTimeout(700);
  await expect(iconOf('Named')).toHaveAttribute('src', own);

  // Another page of the site names none at all.
  site.set('/bare', page('Bare', 'Bare', picture));
  await open('/bare', 'Bare');
  await expect(iconOf('Bare')).toHaveAttribute('src', own);
});

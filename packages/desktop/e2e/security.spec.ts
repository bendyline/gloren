import { expect, test } from '@playwright/test';
import type { WebPreferences } from 'electron';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, startSite } from './site.ts';

let site: Site;
let secureSite: Site;
let folder: string;
let gloren: Gloren;

test.beforeAll(async () => {
  [site, secureSite] = await Promise.all([startSite(), startSite({ secure: true })]);
  folder = await newFolder();
  gloren = await launch(folder);
});
test.afterAll(async () => {
  await gloren?.close();
  site?.close();
  secureSite?.close();
  await removeFolder(folder);
});

test('a page has nothing of Gloren, Electron or Node', async () => {
  await gloren.go(site.host);
  const page = await gloren.page(`${site.url}/`);
  expect(
    await page.evaluate(() =>
      ['glorenHost', 'glorenAi', 'require', 'process', 'module', 'ipcRenderer', 'electron'].filter(
        (name) => name in window,
      ),
    ),
  ).toEqual([]);

  const preferences = await gloren.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((one) => one.getURL() === url);
    // Not in Electron's types, but the only way to see what a page really got.
    const read = Reflect.get(contents ?? {}, 'getLastWebPreferences') as () => WebPreferences;
    const { sandbox, contextIsolation, nodeIntegration, webSecurity, preload } =
      read.call(contents);
    return { sandbox, contextIsolation, nodeIntegration, webSecurity, preload: preload ?? null };
  }, page.url());
  expect(preferences).toEqual({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    preload: null,
  });
});

test('a page cannot reach or open the interface', async () => {
  const page = await gloren.page(`${site.url}/`);
  const reach = await page.evaluate(async () => {
    const fetched = await fetch('app://gloren/index.html').then(
      () => 'reached',
      () => 'refused',
    );
    const framed = await new Promise((done) => {
      const frame = document.createElement('iframe');
      frame.src = 'app://gloren/index.html';
      frame.onload = () => done(frame.contentWindow?.length === 0 ? 'empty' : 'reached');
      setTimeout(() => done('empty'), 1000);
      document.body.append(frame);
    });
    return { fetched, framed };
  });
  expect(reach).toEqual({ fetched: 'refused', framed: 'empty' });
  await page.evaluate(() => {
    location.href = 'app://gloren/index.html';
  });
  await page.waitForTimeout(300);
  const loaded = await gloren.app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter((one) => one.getURL().startsWith('app://gloren/index.html'))
      .map((one) => one.session.storagePath),
  );
  // Only the interface itself, whose session is not on disk.
  expect(loaded).toEqual([null]);
});

test('the interface cannot reach the network', async () => {
  const reached = await gloren.ui.evaluate(
    (url) =>
      fetch(url).then(
        () => 'reached',
        () => 'refused',
      ),
    `${site.url}/headers`,
  );
  expect(reached).toBe('refused');
  const fromSession = await gloren.app.evaluate(async ({ webContents }, url) => {
    const ui = webContents
      .getAllWebContents()
      .find((one) => one.getURL().startsWith('app://gloren/index.html'));
    return ui?.session.fetch(url).then(
      () => 'reached',
      () => 'refused',
    );
  }, `${site.url}/headers`);
  expect(fromSession).toBe('refused');
});

test('sites see a Chrome with a name of its own', async () => {
  await gloren.go(`${site.host}/headers`);
  const page = await gloren.page(`${site.url}/headers`);
  const headers = JSON.parse((await page.locator('body').innerText()).trim());
  expect(headers['user-agent']).toMatch(/ Chrome\/\d+\.0\.0\.0 Safari\/537\.36 Gloren\/0\.1$/);
  expect(headers['user-agent']).not.toContain('Electron');
  expect(await page.evaluate(() => navigator.userAgent)).toBe(headers['user-agent']);
});

test('stops at a certificate that is not valid, until the person goes on', async () => {
  await gloren.go(`${secureSite.url}/next`);
  await expect(gloren.ui.getByRole('heading')).toHaveText(
    /certificate|vouches|not who it says it is/,
  );
  await gloren.ui.getByRole('button', { name: 'I know this site…' }).click();
  await gloren.ui.getByRole('button', { name: 'Go on until Gloren closes' }).click();
  await gloren.page(`${secureSite.url}/next`);
  await expect(gloren.ui.getByRole('button', { name: /not secure/ })).toBeVisible();

  // To a secure site it also sends what Chromium adds, and the page itself says the same.
  await gloren.go(`${secureSite.url}/headers`);
  const page = await gloren.page(`${secureSite.url}/headers`);
  const headers = JSON.parse((await page.locator('body').innerText()).trim());
  const brands: { brand: string; version: string }[] = await page.evaluate(
    () => Reflect.get(navigator, 'userAgentData').brands,
  );
  expect(headers['sec-ch-ua']).toBe(
    brands.map(({ brand, version }) => `"${brand}";v="${version}"`).join(', '),
  );
  expect(headers['accept-language']).toMatch(/^[a-z]{2}(-\w+)?,.*;q=0\.9/);
});

test('a tab with such a certificate comes back after a restart, and asks again', async () => {
  // Answered from inside Electron's event, this crashed two starts out of three.
  for (let start = 0; start < 3; start += 1) {
    await gloren.close();
    gloren = await launch(folder);
    await expect(gloren.ui.getByRole('button', { name: 'I know this site…' })).toBeVisible();
  }
});

test('typed without a scheme, an address tries HTTPS and then HTTP', async () => {
  // A name, because Gloren takes numbers for a local network, where HTTPS is rare.
  const { port } = new URL(site.url);
  await gloren.close();
  gloren = await launch(folder, ['--host-resolver-rules=MAP lighthouse.example 127.0.0.1']);
  await gloren.go(`lighthouse.example:${port}/next`);
  await gloren.page(`http://lighthouse.example:${port}/next`);
  await expect(gloren.ui.getByRole('button', { name: /not secure/ })).toBeVisible();
});

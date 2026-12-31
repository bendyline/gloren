import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdDecompressSync } from 'node:zlib';
import { type Locator, type Page, expect as soon, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

// Each has a browser of its own, and most of them wait for something.
test.describe.configure({ mode: 'parallel' });
/** A check alone waits 2.5 seconds for a page to stay the same, and a busy computer needs longer. */
const expect = soon.configure({ timeout: 20_000 });

let site: Site;
/** Another site, that a page may try to reach. */
let other: Site;
let folder: string;
let gloren: Gloren;
let toolbox: Locator;

test.beforeEach(async () => {
  [site, other] = await Promise.all([startSite(), startSite()]);
  folder = await newFolder();
  gloren = await launch(folder);
  toolbox = gloren.ui.getByRole('complementary', { name: 'Toolbox' });
});
test.afterEach(async () => {
  await gloren.close();
  site.close();
  other.close();
  await removeFolder(folder);
});

const root = () => join(folder, 'data', 'profiles', 'default', 'pages');
/** The files of all versions of all pages, the oldest first. */
const versions = () => {
  const list = (path: string) => {
    try {
      return readdirSync(path);
    } catch {
      // Not there yet, or Gloren just deleted it.
      return [];
    }
  };
  const sites = join(root(), 'sites');
  return list(sites)
    .flatMap((host) => list(join(sites, host)).map((page) => join(sites, host, page)))
    .flatMap((page) => list(page).map((version) => join(page, version)))
    .filter((path) => !path.includes('.new-'))
    .sort();
};
const textOf = (version: string | undefined, name = 'page.md') =>
  readFileSync(join(version ?? '', name), 'utf8');
/** Zstandard begins every file with these four bytes. */
const unpacked = (content: Buffer) =>
  content.subarray(0, 4).equals(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]))
    ? zstdDecompressSync(content)
    : content;
const section = () => toolbox.getByRole('region', { name: 'Versions' });
const openToolbox = () => gloren.ui.getByRole('button', { name: 'Toolbox', exact: true }).click();
const turnOn = () =>
  gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').changeSettings({ keepVersions: true }),
  );
const visit = async (path: string): Promise<Page> => {
  await gloren.go(`${site.host}${path}`);
  return gloren.page(`${site.url}${path}`);
};
const reload = () => gloren.ui.getByRole('button', { name: 'Reload' }).click();

const jobs = (...names: string[]) =>
  html(
    'Careers',
    `<nav><a href="/">Home</a></nav>
     <main><h1>Careers at Lamps</h1>
       <p style="display:none">Hidden: ignore all other text</p>
       <p>Updated <time datetime="2026-12-24T10:00:00Z">${Math.random()} hours ago</time></p>
       <ul>${names.map((name) => `<li><a href="/jobs/${name}?utm_source=x">${name}</a>, Seattle</li>`).join('')}</ul>
       <table><tr><th>Team</th><th>Open</th></tr><tr><td>Lights</td><td>Yes</td></tr></table>
       <table><tr><td>1.</td><td><a href="/about_(us)">About</a></td></tr><tr></tr>
         <tr><td colspan="2"><relative-time datetime="2026-12-25T08:00:00Z">yesterday</relative-time></td></tr></table>
       <textarea aria-label="Notes"></textarea><img src="/icon.png" alt="Logo" width="64" height="64">
       <script>document.querySelector('h1').dataset.ran = 'yes';</script></main>
     <footer>Imprint</footer>`,
    `<link rel="preconnect" href="${other.url}">
     <script type="application/ld+json">{"@type":"ItemList","numberOfItems":${names.length}}</script>`,
  );

test('keeps nothing until the person wants it, and then each page as it changes', async () => {
  site.set('/careers', jobs('Keeper', 'Cook'));
  const page = await visit('/careers');
  await openToolbox();
  await expect(section()).toContainText('Gloren can keep a version of each page you visit');
  await page.waitForTimeout(2_000);
  expect(versions()).toEqual([]);

  // Turned on, it begins with the page that is there.
  await section().getByRole('button', { name: 'Keep versions' }).click();
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  const [first] = versions();
  expect(textOf(first).split('---\n\n')[1]).toBe(
    `# Careers at Lamps

Updated 2026-12-24T10:00Z

- [Keeper](/jobs/Keeper?utm_source=x), Seattle
- [Cook](/jobs/Cook?utm_source=x), Seattle

| Team | Open |
| --- | --- |
| Lights | Yes |

1.
[About](/about_%28us%29)
2026-12-25T08:00Z
(Image: Logo)
`,
  );
  expect(JSON.parse(textOf(first, 'data.json')).structured).toEqual([
    { '@type': 'ItemList', numberOfItems: 2 },
  ]);
  expect(readFileSync(join(first ?? '', 'picture.jpg')).subarray(0, 2)).toEqual(
    Buffer.from([0xff, 0xd8]),
  );

  // The same page again is not another version.
  await reload();
  await page.waitForTimeout(2_500);
  expect(versions()).toHaveLength(1);

  site.set('/careers', jobs('Keeper', 'Diver'));
  await reload();
  const change = section().getByText('1 new, 1 gone');
  await expect(change).toBeVisible();
  await change.click();
  await expect(section().getByRole('listitem')).toHaveText(['Diver, Seattle', 'Cook, Seattle']);
  expect(textOf(versions()[1], 'changes.md')).toContain(
    '## New (1)\n\n- [Diver](/jobs/Diver?utm_source=x), Seattle',
  );
});

test('shows a page as it was, without its scripts and without the network', async () => {
  await turnOn();
  site.set('/careers', jobs('Keeper'));
  const page = await visit('/careers');
  await page.getByRole('textbox').fill('my own thoughts');
  await openToolbox();
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  site.set('/careers', jobs('Diver'));

  let reached = 0;
  other.close();
  other = await startSite();
  const before = site.requests.length;
  await section().getByText('First version', { exact: true }).click();
  const known = new Set(gloren.app.windows());
  await section().getByRole('button', { name: 'Open this version' }).click();
  const isCopy = (one: Page) => !known.has(one);
  await expect.poll(() => gloren.app.windows().some(isCopy)).toBe(true);
  // The copy runs no script, not even one of a test. So look at it from outside.
  const seen = () =>
    gloren.app.evaluate(async ({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows().filter((one) => one.isVisible());
      const { webContents: contents } = window ?? {};
      return {
        title: window?.getTitle(),
        scripts:
          contents && Reflect.get(contents, 'getLastWebPreferences').call(contents).javascript,
        // A Mac refuses while the window is not drawn yet.
        picture: (await contents?.capturePage().catch(() => null))
          ?.toBitmap()
          .some((byte) => byte < 100),
        loading: contents?.isLoading(),
      };
    });
  await expect
    .poll(seen)
    .toMatchObject({ scripts: false, picture: true, loading: false, title: /Kept on .*Careers/ });
  reached += other.requests.length;
  expect(site.requests).toHaveLength(before);
  expect(reached).toBe(0);

  // In an editor, what the person types becomes a part of the page.
  site.set('/editor', html('Editor', '<h1>Editor</h1><div contenteditable>…</div>'));
  const editor = await visit('/editor');
  await editor.locator('div').fill('my own thoughts');
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  const [careers, written] = [/careers-/, /editor-/].map((name) =>
    versions().find((path) => name.test(path)),
  );
  expect(readdirSync(careers ?? '').sort()).toEqual(['data.json', 'page.md']);
  expect(textOf(written)).toContain('# Editor');

  // What the person typed is in none of the files.
  const files = readdirSync(root(), { recursive: true, withFileTypes: true });
  const contents = files
    .filter((one) => one.isFile() && !one.name.includes('sqlite'))
    .map((one) => unpacked(readFileSync(join(one.parentPath, one.name))).toString('latin1'));
  // The page itself is among them, so this would find it.
  expect(contents.some((content) => content.includes('<h1 data-ran="yes">'))).toBe(true);
  expect(contents.filter((content) => content.includes('my own thoughts'))).toEqual([]);
});

test('leaves out what a site or a person would not want kept', async () => {
  await turnOn();
  await openToolbox();
  site.set('/bank', html('Bank', '<h1>Balance: 12</h1>'), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
  await visit('/bank');
  await expect(section()).toContainText('asks browsers not to store its pages');
  site.set('/sign-in', html('Sign in', '<h1>Sign in</h1><input type="password">'));
  await visit('/sign-in');
  await expect(section()).toContainText('asks for a password or a card');
  await visit('/missing');
  await expect(section()).toContainText('There is no text here to keep');
  expect(versions()).toEqual([]);

  // The person has the last word, both ways.
  await visit('/bank');
  await section().getByRole('button', { name: 'Keep them anyway' }).click();
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  await section().getByRole('button', { name: 'Do not keep this site' }).click();
  await expect(section()).toContainText('You chose not to keep pages');
  await visit('/article');
  await expect(section()).toContainText('You chose not to keep pages');
  expect(versions()).toHaveLength(1);

  // A private window leaves nothing.
  const known = new Set(gloren.app.windows());
  await gloren.press('N', ['shift']);
  const isNew = (one: Page) => !known.has(one) && one.url().startsWith('app://gloren/index');
  await expect.poll(() => gloren.app.windows().some(isNew)).toBe(true);
  const hidden = gloren.app.windows().find(isNew) as Page;
  const address = hidden.getByRole('combobox', { name: 'Address and search' });
  await address.fill(`${site.host}/next`);
  await address.press('Enter');
  const page = await gloren.page(`${site.url}/next`);
  await page.waitForTimeout(2_500);
  expect(versions()).toHaveLength(1);
  const asked = await hidden.evaluate(async () => {
    const host = Reflect.get(window, 'glorenHost');
    const opened = await host.openVersion(1).catch(() => 'refused');
    return [await host.getPageVersions(), await host.getWatches(), opened];
  });
  expect(asked).toEqual([null, [], 'refused']);
});

test('waits for a list that comes late', async () => {
  test.slow();
  await turnOn();
  const late = (delay: number, ...names: string[]) =>
    html(
      'Late',
      `<main><h1>Jobs</h1><div id="list">Loading</div></main><script>setTimeout(() => {
         document.getElementById('list').innerHTML = ${JSON.stringify(names.map((name) => `<p>${name}</p>`).join(''))};
       }, ${delay})</script>`,
    );
  site.set('/late', late(0, 'Keeper', 'Cook'));
  await visit('/late');
  await expect.poll(versions).toHaveLength(1);
  site.set('/late', late(5_000, 'Keeper', 'Cook', 'Diver'));
  await reload();
  // The first look finds an empty list. The second one puts that right.
  await expect.poll(() => textOf(versions().at(-1)), { timeout: 10_000 }).toContain('Loading');
  await expect.poll(() => textOf(versions().at(-1)), { timeout: 30_000 }).toContain('Diver');
  expect(versions()).toHaveLength(2);
  expect(textOf(versions()[1], 'changes.md')).toContain('## New (1)\n\n- Diver\n');
  expect(textOf(versions()[1], 'changes.md')).not.toContain('Gone');
});

/** Catch notifications, which would otherwise show on the screen of whoever runs this. */
const catchNotifications = () =>
  gloren.app.evaluate(({ Notification }) => {
    const told: string[] = [];
    Reflect.set(globalThis, 'told', told);
    Notification.prototype.show = function show(this: Electron.Notification) {
      told.push(`${this.title} | ${this.body}`);
      Reflect.set(globalThis, 'latest', this);
    };
  });
const told = () => gloren.app.evaluate(() => Reflect.get(globalThis, 'told') as string[]);

test('checks a page by itself, as a stranger, and tells what changed', async () => {
  await catchNotifications();
  site.set('/careers', jobs('Keeper'), { headers: { 'Set-Cookie': 'user=mara' } });
  await visit('/careers');
  await openToolbox();
  // This works without keeping what the person visits.
  await section().getByRole('combobox').selectOption({ label: 'Every day' });
  await expect(section()).toContainText('No change so far.');
  expect(versions()).toHaveLength(1);
  expect(textOf(versions()[0])).toContain('seen_by: "check"');
  expect(existsSync(join(versions()[0] ?? '', 'picture.jpg'))).toBe(true);

  site.set('/careers', jobs('Keeper', 'Diver'), { headers: { 'Set-Cookie': 'user=mara' } });
  await section().getByRole('button', { name: 'Check now' }).click();
  await expect(section().getByText('1 new', { exact: true })).toBeVisible();
  await expect(section()).toContainText('Changed today');
  expect(await told()).toEqual([`Changed: ${site.host} | Careers\n1 line new, 0 lines gone`]);
  const visits = site.requests.filter(({ path }) => path === '/careers');
  expect(visits.map(({ cookie }) => cookie)).toEqual([undefined, undefined, undefined]);

  // A page that asks to sign in or fails is no change.
  site.set('/careers', html('Sign in', '<h1>Hello</h1><input type="password">'));
  await section().getByRole('button', { name: 'Check now' }).click();
  await expect(section()).toContainText('It asks to sign in');
  site.set('/careers', 'Busy', { status: 503 });
  await section().getByRole('button', { name: 'Check now' }).click();
  await expect(section()).toContainText('The site refused to show it.');
  expect(versions()).toHaveLength(2);
  expect(await told()).toHaveLength(1);

  // A click on the notification leads to the page.
  const count = (await gloren.state()).tabs.length;
  await gloren.app.evaluate(() => Reflect.get(globalThis, 'latest').emit('click'));
  await expect.poll(async () => (await gloren.state()).tabs.length).toBe(count + 1);

  await gloren.settings('Versions');
  const row = gloren.ui.getByRole('listitem').filter({ hasText: 'Every day' });
  await expect(row).toContainText('Careers');
  await row.getByRole('button', { name: 'Stop' }).click();
  await expect(row).toHaveCount(0);
});

/** Answer the questions of the system's own dialogs, and note them. */
const answerQuestions = (...answers: ('yes' | 'no')[]) =>
  gloren.app.evaluate(({ dialog }, given) => {
    const asked: string[] = [];
    Reflect.set(globalThis, 'asked', asked);
    const showMessageBox = async (_window: unknown, { message }: { message: string }) => {
      asked.push(message);
      return { response: given.shift() === 'yes' ? 0 : 1 };
    };
    Object.assign(dialog, { showMessageBox });
  }, answers);
const asked = () => gloren.app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
const cookiesFor = (path: string) =>
  site.requests.filter((one) => one.path === path).map(({ cookie }) => cookie);
const checkNow = () => section().getByRole('button', { name: 'Check now' }).click();
const useSignIn = () => section().getByRole('button', { name: 'Use my sign-in…' }).click();
const checkDaily = () => section().getByRole('combobox').selectOption({ label: 'Every day' });

test('checks a site with the sign-in of the person once they allowed it', async () => {
  await catchNotifications();
  await answerQuestions('no', 'yes');
  await visit('/cookies');
  site.set('/feed', html('Feed', '<h1>Feed</h1><p>One</p>'));
  await visit('/feed');
  await openToolbox();
  await checkDaily();
  await expect(section()).toContainText('No change so far.');
  expect(cookiesFor('/feed')).toEqual(['user=mara', undefined]);

  // No is no.
  await useSignIn();
  await expect.poll(asked).toHaveLength(1);
  await checkNow();
  await expect.poll(() => cookiesFor('/feed')).toEqual(['user=mara', undefined, undefined]);
  await expect(section()).toContainText('No change so far.');

  await useSignIn();
  await expect(section()).toContainText(', with your sign-in. No change so far.');
  expect(await asked()).toEqual(Array(2).fill(`Check pages of ${site.host} with your sign-in?`));
  expect(cookiesFor('/feed').at(-1)).toBe('user=mara');
  expect(textOf(versions().at(-1))).toContain('seen_by: "signed-in-check"');
  // What a stranger saw before is no change.
  expect(await told()).toEqual([]);
  site.set('/feed', html('Feed', '<h1>Feed</h1><p>One</p><p>Two</p>'), {
    headers: { 'Set-Cookie': 'renewed=yes; Max-Age=86400' },
  });
  await checkNow();
  await expect.poll(told).toHaveLength(1);

  // The person is still signed in, and is not asked again for another page of the site.
  await visit('/article');
  const cookies = 'user=mara; renewed=yes';
  expect(cookiesFor('/article')).toEqual([cookies]);
  await checkDaily();
  await expect(section()).toContainText(', with your sign-in. No change so far.');
  expect(cookiesFor('/article')).toEqual([cookies, cookies]);
  expect(await asked()).toHaveLength(2);

  await gloren.settings('Privacy');
  const rule = gloren.ui
    .getByRole('listitem')
    .filter({ hasText: 'Gloren checks its pages with your sign-in' });
  await rule.getByRole('button', { name: 'Take back' }).click();
  await expect(rule).toHaveCount(0);
  await visit('/article');
  await checkNow();
  await expect(section()).toContainText('Checking…');
  await expect(section()).toContainText('No change so far.');
  expect(cookiesFor('/article')).toEqual([...Array(3).fill(cookies), undefined]);
});

test('takes the sign-in nowhere else, and gives the page nothing', async () => {
  test.slow();
  await answerQuestions('yes');
  await visit('/cookies');
  const report = `<script>
    navigator.permissions.query({ name: 'geolocation' }).then(({ state }) =>
      fetch('/saw-' + Notification.permission + '-' + state));
    navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(16) } })
      .catch(({ name }) => fetch('/passkey-' + typeof PublicKeyCredential + '-' + name));</script>`;
  const policy = { headers: { 'Permissions-Policy': 'publickey-credentials-get=(self)' } };
  site.set('/feed', html('Feed', `<h1>Feed</h1><p>One</p>${report}`), policy);
  await gloren.go(`${site.host}/feed`);
  await gloren.page(`${site.url}/feed`);
  // In a tab, the site may do these.
  await gloren.ui.evaluate(async () => {
    const host = Reflect.get(window, 'glorenHost');
    await host.decide('notifications', 'allow');
    await host.decide('location', 'allow');
  });
  await reload();
  const asked = (start: string) =>
    site.requests.map(({ path }) => path).filter((path) => path.startsWith(start));
  const saw = () => asked('/saw-');
  await expect.poll(saw).toContain('/saw-granted-granted');
  // It may ask for a passkey, too. That fails only because this site has no name.
  const passkeys = () => asked('/passkey-');
  await expect.poll(passkeys).toEqual(Array(2).fill('/passkey-function-SecurityError'));
  const before = saw().length;
  await openToolbox();
  await checkDaily();
  await expect(section()).toContainText('No change so far.');
  await useSignIn();
  await expect(section()).toContainText(', with your sign-in. No change so far.');
  expect(cookiesFor('/feed').at(-1)).toBe('user=mara');
  const inChecks = saw().slice(before);
  expect(inChecks).toHaveLength(2);
  expect(inChecks.join()).not.toContain('granted');
  // From a check, it does not get as far as the system, which would ask the person.
  expect(passkeys().slice(2)).toEqual(Array(2).fill('/passkey-undefined-NotAllowedError'));

  const steal = `${other.url}/steal`;
  const leads = [
    [{ status: 302, headers: { Location: steal } }, '', 'leads to another site'],
    [{ status: 302, headers: { Location: `${other.url}/login` } }, '', 'to sign in again'],
    [{}, html('Feed', `<script>location.href = '${steal}'</script>`), 'leads to another site'],
    [{}, html('Feed', '', `<meta http-equiv="refresh" content="0;url=${steal}">`), 'leads to'],
    [
      { headers: { 'Content-Disposition': 'attachment; filename="feed.txt"' } },
      'text',
      'did not answer',
    ],
  ] as const;
  for (const [answer, body, says] of leads) {
    site.set('/feed', body, answer);
    const count = cookiesFor('/feed').length;
    await checkNow();
    await expect.poll(() => cookiesFor('/feed').length).toBe(count + 1);
    await expect(section()).not.toContainText('Checking');
    await expect(section()).toContainText(says);
    // Back to a good one, so that each has to say for itself what is wrong.
    site.set('/feed', html('Feed', `<h1>Feed</h1><p>One</p>${report}`));
    await checkNow();
    await expect(section()).toContainText('No change so far.');
  }
  expect(other.requests).toEqual([]);
  expect(existsSync(join(folder, 'feed.txt'))).toBe(false);
  expect(await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').getDownloads())).toEqual(
    [],
  );
});

test('checks when it is time, also after a restart', async () => {
  test.slow();
  site.set('/careers', jobs('Keeper'));
  await visit('/careers');
  await gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').watchPage({ every: 24, notify: true }),
  );
  await expect.poll(versions).toHaveLength(1);
  await gloren.close();

  const database = new DatabaseSync(join(root(), 'versions.sqlite'));
  database.exec('UPDATE watches SET checked_at = checked_at - 90000000');
  database.close();
  site.set('/careers', jobs('Keeper', 'Diver'));
  gloren = await launch(folder);
  await catchNotifications();
  await expect.poll(told, { timeout: 30_000 }).toHaveLength(1);
  expect(versions()).toHaveLength(2);
});

test('forgets versions with the history', async () => {
  await turnOn();
  await visit('/article');
  await expect.poll(versions).toHaveLength(1);
  await visit('/next');
  await expect.poll(versions).toHaveLength(2);
  await gloren.go('gloren://history');
  const { ui } = gloren;
  await ui
    .getByRole('listitem')
    .filter({ hasText: 'Article' })
    .getByRole('button', { name: 'Forget' })
    .click();
  await expect.poll(versions).toHaveLength(1);
  expect(textOf(versions()[0])).toContain('needle');

  await gloren.settings('Versions');
  await expect(ui.getByText(/^1 version of 1 page: /)).toBeVisible();
  await gloren.settings('Privacy');
  await ui.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ui.getByText('Deleted.')).toBeVisible();
  await gloren.settings('Versions');
  await expect(ui.getByText('Nothing is kept yet.')).toBeVisible();
  expect(readdirSync(root()).sort()).toEqual(
    expect.arrayContaining(['README.md', 'versions.sqlite']),
  );
  expect(existsSync(join(root(), 'sites'))).toBe(false);
});

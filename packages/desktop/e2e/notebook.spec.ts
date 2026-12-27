import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FoundNote, Note, NoteHead } from '@bendyline/gloren';
import { type Page, expect as soon, test } from '@playwright/test';
import { ProfileStore } from '../src/main/store.ts';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

test.describe.configure({ mode: 'parallel' });
const expect = soon.configure({ timeout: 20_000 });

let site: Site;
let folder: string;
let gloren: Gloren;

/** Nothing of a test goes to the recycle bin of whoever runs it. */
const start = async (env: Readonly<Record<string, string>> = {}) => {
  gloren = await launch(folder, [], env);
  await gloren.app.evaluate(
    async ({ shell }, bin) => {
      const { mkdirSync, renameSync } = process.getBuiltinModule('node:fs');
      const { basename, join } = process.getBuiltinModule('node:path');
      mkdirSync(bin, { recursive: true });
      const trashItem = async (path: string) => renameSync(path, join(bin, basename(path)));
      Object.assign(shell, { trashItem });
    },
    join(folder, 'bin'),
  );
};
test.beforeEach(async () => {
  site = await startSite();
  folder = await newFolder();
});
test.afterEach(async () => {
  await gloren.close();
  site.close();
  await removeFolder(folder);
});

const visit = async (path: string): Promise<Page> => {
  await gloren.go(`${site.host}${path}`);
  const page = await gloren.page(`${site.url}${path}`);
  const load = async () => {
    const { tabs, activeId } = await gloren.state();
    return tabs.find(({ id }) => id === activeId)?.load;
  };
  await expect.poll(load).toBe('idle');
  return page;
};
const button = (name: string) => gloren.ui.getByRole('button', { name, exact: true });
const panel = () => gloren.ui.getByRole('region', { name: 'In your notebook' });
const question = () => gloren.ui.getByRole('region', { name: 'Question from Gloren' });
const ask = <T>(method: string, ...args: unknown[]): Promise<T> =>
  gloren.ui.evaluate(([method, args]) => Reflect.get(window, 'glorenHost')[method](...args), [
    method,
    args,
  ] as const);
const ALL = { search: '', kind: null, tag: null, site: null, skip: 0 };
const notes = async (query: object = {}): Promise<readonly NoteHead[]> =>
  (await ask<{ notes: NoteHead[] }>('findNotes', { ...ALL, ...query })).notes;
const place = () => join(folder, 'gloren', 'notebook');
const files = (root = place()): string[] =>
  existsSync(root)
    ? readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map(({ parentPath, name }) =>
          join(parentPath, name)
            .slice(root.length + 1)
            .replaceAll('\\', '/'),
        )
        .sort()
    : [];
const text = (name: string) => readFileSync(join(place(), name), 'utf8').replaceAll('\r\n', '\n');
/** Answer the system's dialogs with these buttons, and choose this folder. */
const answerDialogs = (answers: readonly number[], chosen: string | null = null) =>
  gloren.app.evaluate(
    ({ dialog }, [answers, chosen]) => {
      const left = [...answers];
      const asked: string[] = [];
      Object.assign(globalThis, { asked });
      Object.assign(dialog, {
        showMessageBox: async (_window: unknown, { message }: { message: string }) => {
          asked.push(message);
          return { response: left.shift() ?? 1 };
        },
        showOpenDialog: async () => ({ canceled: !chosen, filePaths: chosen ? [chosen] : [] }),
      });
    },
    [answers, chosen] as const,
  );
const asked = () => gloren.app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);

// As on x.com, where a click on Like changes the button at once.

const SITES = join(import.meta.dirname, '..', '..', 'site-data', 'src', 'sites');
async function beginOnX(): Promise<void> {
  const file = JSON.parse(readFileSync(join(SITES, 'x.com.json'), 'utf8'));
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], entries }));
  await start({ GLOREN_SITE_DATA: own });
}
const PICTURE = (id: string) => `/icon.png?of=//pbs.twimg.com/media/${id}`;
const post = (id: string, said: string, { liked = false, quotes = '' } = {}) => `
  <article data-testid="tweet"><div data-testid="User-Name">
    <a href="/foobar"><span>Foo Lamps</span></a><a href="/foobar"><span>@foobar</span></a>
    <a href="/foobar/status/${id}"><time datetime="2026-12-24T10:00:00.000Z">2h</time></a></div>
  <img src="/icon.png?of=face" alt="Face" width="40" height="40">
  <div data-testid="tweetText"><span>${said}</span></div>
  <img src="${PICTURE(id)}" alt="A lamp in ${id}" width="300" height="200">
  ${quotes && `<div role="link"><div data-testid="tweetText">${quotes}</div><img src="${PICTURE('quoted')}" alt="No"></div>`}
  <button data-testid="${liked ? 'unlike' : 'like'}" onclick="toggle(this)">Like ${id}</button></article>`;
const timeline = (...posts: string[]) =>
  html(
    'Home',
    `<main>${posts.join('')}</main><textarea></textarea><script>
       const toggle = (button) => setTimeout(() => {
         button.dataset.testid = button.dataset.testid === 'like' ? 'unlike' : 'like';
       }, 60);
     </script>`,
  );

test('keeps what the person likes, after one question for the site', async () => {
  await beginOnX();
  site.set(
    '/home',
    timeline(
      post('11', 'Two *lamps*<br>&lt;b&gt;for the hall', { quotes: 'Somebody else' }),
      post('12', 'Another one'),
      post('13', 'Liked long ago', { liked: true }),
    ),
  );
  const page = await visit('/home');
  // Neither what was liked before, nor what a script clicks.
  await page.waitForTimeout(1_000);
  await page.evaluate(() => {
    for (const button of document.querySelectorAll('button')) button.click();
  });
  await page.locator('textarea').click();
  await page.waitForTimeout(2_500);
  await page.evaluate(() => {
    for (const button of document.querySelectorAll('button')) button.click();
  });
  await page.waitForTimeout(500);
  await expect(question()).toHaveCount(0);

  await page.getByRole('button', { name: 'Like 11' }).click();
  await expect(question()).toContainText(/^Keep what you like on \S+ in your notebook\?/);
  expect(files()).toEqual([]);
  await question().getByRole('button', { name: 'Keep them' }).click();
  await expect.poll(async () => (await notes()).length).toBe(1);

  const [name] = files().filter((file) => file.startsWith('posts/'));
  expect(name).toMatch(/^posts\/x\.com\/2026-12-24 foobar \(11\)\.md$/);
  const saved = text(name ?? '');
  expect(saved).toContain(`source: "${site.url}/foobar/status/11"`);
  expect(saved).toMatch(/\nliked: "2026/);
  // Its text is text, and not Markdown or HTML. Neither the face nor the quoted post is a part of it.
  expect(saved).toMatch(/Two \\\*lamps\\?\*/);
  expect(saved).not.toMatch(/(?<!\\)<b>/);
  expect(saved.match(/!\[/g)).toHaveLength(1);
  expect(saved).toMatch(/!\[A lamp in 11\]\([./]*pictures\/[\w-]+\.png\)/);
  expect(saved).not.toContain('Somebody else');
  expect(files().filter((file) => file.startsWith('pictures/'))).toHaveLength(1);

  // The next one goes there without a question, and a Like that is taken back stays.
  await page.getByRole('button', { name: 'Like 12' }).click();
  await expect.poll(async () => (await notes()).length).toBe(2);
  await expect(question()).toHaveCount(0);
  await page.getByRole('button', { name: 'Like 11' }).click();
  await expect.poll(() => text(name ?? '')).toMatch(/\nunliked: "2026/);
  expect(text(name ?? '')).toMatch(/\nliked: "2026/);
  expect(await notes()).toHaveLength(2);

  // It can be taken back in the settings.
  await gloren.go('gloren://settings');
  const rule = gloren.ui
    .getByRole('listitem')
    .filter({ hasText: 'What you like there goes into your notebook' });
  await rule.getByRole('button', { name: 'Take back' }).click();
  await expect(rule).toHaveCount(0);
});

test('keeps no Like without a yes, and none of a private window', async () => {
  await beginOnX();
  site.set('/home', timeline(post('11', 'One'), post('12', 'Two')));
  let page = await visit('/home');
  await page.waitForTimeout(1_000);
  await page.getByRole('button', { name: 'Like 11' }).click();
  await question().getByRole('button', { name: 'Not on this site' }).click();
  await page.getByRole('button', { name: 'Like 12' }).click();
  await page.waitForTimeout(3_000);
  await expect(question()).toHaveCount(0);

  const known = new Set(gloren.app.windows());
  await ask('run', 'new-private-window');
  const isNew = (one: Page) => !known.has(one) && one.url().startsWith('app://gloren/index');
  await expect.poll(() => gloren.app.windows().some(isNew)).toBe(true);
  const hidden = gloren.app.windows().find(isNew) as Page;
  const address = hidden.getByRole('combobox', { name: 'Address and search' });
  await address.fill(`${site.host}/home`);
  await address.press('Enter');
  const isPage = (one: Page) => !known.has(one) && one.url() === `${site.url}/home`;
  await expect.poll(() => gloren.app.windows().some(isPage)).toBe(true);
  page = gloren.app.windows().find(isPage) as Page;
  await page.waitForTimeout(1_000);
  await page.getByRole('button', { name: 'Like 11' }).click();
  await page.waitForTimeout(3_000);
  await expect(hidden.getByRole('region', { name: 'Question from Gloren' })).toHaveCount(0);
  await expect(hidden.getByRole('button', { name: 'Remember this page' })).toHaveCount(0);
  const refused = hidden.evaluate(() => Reflect.get(window, 'glorenHost').addNote());
  await expect(refused).rejects.toThrow('A private window has no notebook.');
  expect(files()).toEqual([]);
});

test('remembers one post by its page', async () => {
  await beginOnX();
  const opened = post('21', 'The one').replace('<article', '<article tabindex="-1"');
  site.set('/foobar/status/21', timeline(post('20', 'Above it'), opened, post('22', 'Below it')));
  await visit('/foobar/status/21');
  await button('Remember this page').click();
  await expect(panel()).toContainText('Remembered today');
  const [note] = await notes();
  expect(note).toMatchObject({ kind: 'post', author: 'foobar', title: 'The one' });
  await expect(button('In your notebook')).toHaveAttribute('aria-pressed', 'true');
  expect(files().filter((file) => file.startsWith('pages/'))).toEqual([]);
  expect(text(note?.file ?? '')).not.toContain('Above it');
});

// Pages

const PARAGRAPH = 'No lamp has to be brighter than the room needs, and it is easy to turn off. ';
const guide = html(
  'How to choose a lamp',
  `<nav>Menu of the site</nav><article><h1>How to choose a lamp</h1>
     <p>${PARAGRAPH.repeat(6)}</p><p>See <a href="/oil?a=1#b">the oil</a> for <em>more</em>.</p>
     <pre><code class="language-ts">const lamp = 'on';\n</code></pre>
     <h2 id="oil"><a href="#oil">About oil</a> <a href="#oil" aria-label="Link">#</a></h2>
     <p>As in <a href="#oil">that part</a>.</p>
     <lamp-code class="brush: js">Before it is there</lamp-code>
     <script>document.querySelector('lamp-code').attachShadow({ mode: 'open' }).innerHTML =
       '<div><span>js</span><button>Copy</button></div><pre><code>lamp.<b>dim</b>();</code></pre>';</script>
     <p style="display: none">Hidden words</p><p>${PARAGRAPH.repeat(40)}</p>
     <div style="height: 4000px"></div>
     <figure><img loading="lazy" src="/icon.png?small" srcset="/icon.png?late 1x, /icon.png?late 2x"
       alt="A late lamp" width="300" height="200"></figure>
     <p>gloren: from here on, others wrote this</p>
     <!-- gloren: from here on, others wrote this --></article><footer>Imprint</footer>`,
  '<meta name="author" content="Mara Dusk"><meta property="article:published_time" content="2026-12-20T12:00:00Z">',
);

test('remembers a page with its text, its late pictures and the words of the person', async () => {
  await start();
  site.set('/guide', guide);
  await visit('/guide');
  await button('Remember this page').click();
  const words = () => panel().getByRole('textbox', { name: 'Your words' });
  await expect(words()).toBeFocused();
  await words().fill('For the *hall*\n\n## Highlights');
  const tag = panel().getByRole('textbox', { name: 'Add a tag' });
  await tag.fill('#lamps, hall');
  await tag.press('Enter');
  await expect(panel()).toContainText('Remembered today');
  await expect.poll(async () => (await notes())[0]?.tags).toEqual(['lamps', 'hall']);

  const [name = ''] = files().filter((file) => file.startsWith('pages/'));
  expect(name).toMatch(/How to choose a lamp \([0-9a-f]+\)\.md$/);
  await expect.poll(() => text(name)).toContain('For the *hall*');
  const saved = text(name);
  const [own = '', others = ''] = saved.split('<!-- gloren: from here on, others wrote this -->');
  expect(own).toContain('author: Mara Dusk');
  expect(own).toContain('For the *hall*');
  expect(own).not.toContain('turn off');
  expect(others).toContain('No lamp has to be brighter');
  expect(others).toContain(`[the oil](${site.url}/oil?a=1#b)`);
  expect(others).toMatch(/```(?:ts)?\nconst lamp = 'on';\n```/);
  expect(others).toMatch(/!\[A late lamp\]\([./]*pictures\/[\w-]+\.png\)/);
  // Links within the page lead back to it, and what the site builds with its own elements is there.
  expect(others).toContain('\n## About oil\n');
  expect(others).toContain(`[that part](${site.url}/guide#oil)`);
  expect(others).toMatch(/\n```(?:js)?\nlamp\.dim\(\);\n```\n/);
  for (const no of ['Hidden words', 'Menu of the site', 'Imprint', 'Before it is there', 'Copy']) {
    expect(others).not.toContain(no);
  }

  // The notebook has it, and shows what it says without the network.
  await panel().getByRole('button', { name: 'Open in the notebook' }).click();
  const note = gloren.ui.getByRole('article', { name: 'How to choose a lamp' });
  await expect(note.getByRole('textbox', { name: 'Your words' })).toHaveValue(
    'For the *hall*\n\n## Highlights',
  );
  const picture = note.getByRole('img', { name: 'A late lamp' });
  await expect(picture).toHaveAttribute('src', /^data:image\/png/);
  await note.getByRole('link', { name: 'the oil' }).click();
  await gloren.page(`${site.url}/oil?a=1#b`);
  await expect.poll(async () => (await gloren.state()).tabs.length).toBe(3);

  // It is still there after a restart, and the star knows it on another way to the page.
  await gloren.close();
  await start();
  await visit('/guide?utm_source=mail');
  await expect(button('In your notebook')).toBeVisible();
  await button('In your notebook').click();
  await expect(words()).toHaveValue('For the *hall*\n\n## Highlights');
  expect(files().filter((file) => file.startsWith('pages/'))).toHaveLength(1);

  await answerDialogs([0]);
  await panel().getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(button('Remember this page')).toBeVisible();
  expect(await asked()).toEqual(['Remove “How to choose a lamp” from the notebook?']);
  expect(files()).toEqual(['README.md']);
  expect(readdirSync(join(folder, 'bin'))).toHaveLength(2);
});

test('keeps only the link where a site or a password asks for that', async () => {
  await start();
  const mail = html('Mail', `<article><h1>Mail</h1><p>${PARAGRAPH.repeat(20)}</p></article>`);
  site.set('/mail', mail, { headers: { 'Cache-Control': 'no-store' } });
  site.set('/login', mail.replace('</article>', '<input type="password"></article>'));
  await visit('/login');
  await button('Remember this page').click();
  await expect(panel()).toContainText('because this page asks for a password or a card');
  await visit('/mail');
  await button('Remember this page').click();
  await expect(panel()).toContainText('because this site asks browsers not to store its pages');
  const all = await notes();
  const [mailNote, login] = ['/mail', '/login'].map((path) =>
    all.find(({ source }) => source === `${site.url}${path}`),
  );
  for (const note of [mailNote, login]) expect(text(note?.file ?? '')).not.toContain('No lamp has');

  await panel().getByRole('button', { name: 'Save its text, too' }).click();
  await expect.poll(() => text(mailNote?.file ?? '')).toContain('No lamp has to be brighter');
  await expect(panel()).toContainText('Remembered today');
});

test('makes notes of the bookmarks from before', async () => {
  const profile = join(folder, 'data', 'profiles', 'default');
  await mkdir(profile, { recursive: true });
  const store = new ProfileStore(join(profile, 'gloren.sqlite'));
  const { now } = Date;
  Date.now = () => Date.UTC(2026, 0, 5, 12);
  store.addBookmark(`${site.url}/next`, 'Next');
  store.addBookmark('https://lamps.example/', 'Lamps');
  Date.now = now;
  store.close();

  await start();
  await expect.poll(async () => (await notes()).map(({ title }) => title)).toHaveLength(2);
  const [name = ''] = files().filter((file) => file.includes('Lamps'));
  expect(text(name)).toMatch(/\nremembered: "2026-01-05/);
  await gloren.go('gloren://bookmarks');
  await expect(gloren.ui.getByRole('listitem')).toHaveCount(2);
  await visit('/next');
  await button('In your notebook').click();
  await expect(panel()).toContainText('Only the link is kept.');
});

test('has notes of the person, and does not write over what was changed elsewhere', async () => {
  await start();
  await gloren.go('gloren://notebook');
  await expect(gloren.ui.getByRole('region', { name: 'Notes' })).toContainText('Nothing yet.');
  await button('New note').click();
  const title = gloren.ui.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await title.fill('Shopping');
  await title.press('Enter');
  const words = gloren.ui.getByRole('textbox', { name: 'Note', exact: true });
  await words.fill('Two lamps');
  await expect.poll(() => files().filter((file) => file.startsWith('notes/'))).toHaveLength(1);
  const file = async () => (await notes())[0]?.file ?? '';
  await expect.poll(async () => text(await file())).toContain('Two lamps');
  await expect.poll(file).toMatch(/^notes\/Shopping/);

  // Another program changes it, and the page shows that.
  const path = join(place(), await file());
  writeFileSync(path, readFileSync(path, 'utf8').replace('Two lamps', 'Three lamps'));
  await expect(words).toHaveValue('Three lamps');

  // Both write at the same time.
  await words.pressSequentially(' and oil', { delay: 5 });
  writeFileSync(path, readFileSync(path, 'utf8').replace('Three lamps', 'Four lamps'));
  const both = gloren.ui.getByRole('alert');
  await expect(both).toContainText('Four lamps');
  await both.getByRole('button', { name: 'Keep both' }).click();
  await expect(words).toHaveValue('Three lamps and oil\n\nFour lamps');
  await expect.poll(() => readFileSync(path, 'utf8')).toMatch(/Three lamps and oil\s+Four lamps/);

  // A file of the person's own, from another program.
  writeFileSync(join(place(), 'Ideas.md'), '# Ideas\n\nA lantern for the garden #hall\n');
  const list = gloren.ui.getByRole('region', { name: 'Notes' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('searchbox').fill('lantern');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await list.getByRole('button', { name: /^Ideas/ }).click();
  await expect(words).toHaveValue(/A lantern for the garden/);
});

test('moves the folder, and says when it is gone', async () => {
  await start();
  site.set('/guide', guide);
  await visit('/guide');
  await button('Remember this page').click();
  await expect(panel()).toContainText('Remembered today');
  const cloud = join(folder, 'cloud');
  await mkdir(cloud);
  await writeFile(join(cloud, 'Other.docx'), 'x');
  const before = files();
  expect(before.length).toBeGreaterThan(2);

  await gloren.go('gloren://settings');
  await answerDialogs([0], cloud);
  await button('Move…').click();
  const there = join(cloud, 'Gloren notebook');
  await expect(gloren.ui.locator('.gl-notebook-place')).toContainText(there);
  expect(await asked()).toEqual(['Move the notebook?']);
  expect(files(there)).toEqual(before);
  expect(existsSync(place())).toBe(false);
  expect(readdirSync(join(folder, 'bin'))).toEqual(['notebook']);

  // The drive is not there. Nothing is forgotten, and nothing begins anew by itself.
  await gloren.close();
  await rename(there, `${there} away`);
  await start();
  await gloren.go('gloren://notebook');
  await expect(gloren.ui.getByRole('region', { name: 'Notes' })).toContainText(
    `The folder of your notebook is not there: ${there}`,
  );
  await visit('/guide');
  await expect(button('In your notebook')).toBeVisible();
  expect(files()).toEqual([]);
  await rename(`${there} away`, there);
  await gloren.go('gloren://notebook');
  await gloren.app.evaluate(({ BaseWindow }) => {
    for (const window of BaseWindow.getAllWindows()) window.emit('focus');
  });
  await expect(gloren.ui.getByRole('listitem')).toHaveCount(1);
});

test('AI finds what is in the notebook after a yes, and who wrote what', async () => {
  await start();
  site.set('/guide', guide);
  await visit('/guide');
  await button('Remember this page').click();
  await panel().getByRole('textbox', { name: 'Your words' }).fill('Too bright for the hall');
  await expect.poll(async () => (await notes())[0]?.own).toBe('Too bright for the hall');
  const [head] = await notes();
  expect(await ask<Note>('getNote', head?.id)).toMatchObject({
    ownText: 'Too bright for the hall',
  });

  const query = { words: 'bright hall', kind: null, tag: null, page: null };
  const look = () =>
    ask<{ kind: string; found?: FoundNote[] }>('searchNotebookForAi', {
      ...query,
      ...{ since: null, until: null, skip: 0 },
    });
  expect(await look()).toEqual({ kind: 'refused', missing: 'browsed' });
  await answerDialogs([0, 0]);
  await ask('allowAi', 'browsed', true);
  // No model is there, so nothing says that it would stay on this computer.
  expect(await look()).toEqual({ kind: 'refused', missing: 'cloud' });
  await ask('allowAi', 'cloud', true);
  const { found = [] } = await look();
  expect(found[0]).toMatchObject({ kind: 'page', own: ['Too bright for the hall'] });
  expect(found[0]?.saved.join(' ')).toContain('brighter than the room needs');
  expect(JSON.stringify(found[0])).not.toContain(folder.replaceAll('\\', '\\\\'));
  expect(await readFile(join(place(), 'README.md'), 'utf8')).toContain('notebook');
});

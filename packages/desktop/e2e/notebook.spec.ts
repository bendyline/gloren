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
const ALL = {
  ...{ search: '', kind: null, tag: null, site: null, person: null, folder: null, skip: 0 },
};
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

const AI = join(import.meta.dirname, 'stand-in-ai.mjs');

// As on x.com, where a click on Like changes the button at once.

const SITES = join(import.meta.dirname, '..', '..', 'site-data', 'src', 'sites');
async function beginOnX(): Promise<void> {
  const file = JSON.parse(readFileSync(join(SITES, 'x.com.json'), 'utf8'));
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  const people = { page: `${site.url}/:name` };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], people, entries }));
  site.set('/face.gif', FACE, { headers: { 'Content-Type': 'image/gif' } });
  await start({ GLOREN_SITE_DATA: own });
}
/** Other than the pictures in the posts, to tell them apart by their files. */
const FACE = Buffer.from('R0lGODlhAQABAAAAACwAAAAAAQABAAA=', 'base64').toString('latin1');
const PICTURE = (id: string) => `/icon.png?of=//pbs.twimg.com/media/${id}`;
const faceOf = (author: string, file: string) => `<a href="/${author}">
  <img src="/${file}?of=//pbs.twimg.com/profile_images/${author}.jpg" alt="Face" width="40" height="40"></a>`;
const post = (
  id: string,
  said: string,
  { liked = false, quotes = '', author = 'foobar', name = 'Foo Lamps' } = {},
) => `
  <article data-testid="tweet"><div>${faceOf('sharer', 'icon.png')} Somebody shared this</div>
  ${faceOf(author, 'face.gif')}<div data-testid="User-Name">
    <a href="/${author}"><span>${name}</span></a><a href="/${author}"><span>@${author}</span></a>
    <a href="/${author}/status/${id}"><time datetime="2026-12-24T10:00:00.000Z">2h</time></a></div>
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
  const pictures = () => files().filter((file) => file.startsWith('pictures/'));
  // Beside it is who wrote it, with their own picture.
  const person = () =>
    files().includes('people/x.com/foobar.md') ? text('people/x.com/foobar.md') : '';
  await expect.poll(person).toMatch(/\n!\[Foo Lamps\]\(\.\.\/\.\.\/pictures\/[\w-]+\.gif\)\n$/);
  const about = person();
  expect(about).toContain(`source: "${site.url}/foobar"`);
  expect(about).toContain('\n# Foo Lamps\n');
  expect(pictures()).toHaveLength(2);

  // The next one goes there without a question, and a Like that is taken back stays.
  await page.getByRole('button', { name: 'Like 12' }).click();
  await expect.poll(async () => (await notes()).length).toBe(2);
  await expect(question()).toHaveCount(0);
  await page.getByRole('button', { name: 'Like 11' }).click();
  await expect.poll(() => text(name ?? '')).toMatch(/\nunliked: "2026/);
  expect(text(name ?? '')).toMatch(/\nliked: "2026/);
  expect(await notes()).toHaveLength(2);
  expect(person()).toBe(about);
  expect(pictures()).toHaveLength(2);

  // It can be taken back in the settings.
  await gloren.settings('Privacy');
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
  const refused = hidden.evaluate(() => Reflect.get(window, 'glorenHost').addNote(null));
  await expect(refused).rejects.toThrow('A private window has no notebook.');
  expect(files()).toEqual([]);
});

test('shows who wrote a post, and all that is from them', async () => {
  await beginOnX();
  const mara = { author: 'mara', name: 'Mara Dusk' };
  const posts = [post('11', 'One'), post('12', 'Two', mara), post('13', 'Three')];
  site.set('/home', timeline(...posts));
  const page = await visit('/home');
  await page.waitForTimeout(1_000);
  await page.getByRole('button', { name: 'Like 11' }).click();
  await question().getByRole('button', { name: 'Keep them' }).click();
  for (const [index, id] of ['12', '13'].entries()) {
    await expect.poll(async () => (await notes()).length).toBe(index + 1);
    // The order of the list goes by the second.
    await page.waitForTimeout(1_100);
    await page.getByRole('button', { name: `Like ${id}` }).click();
  }
  await expect.poll(async () => (await notes()).length).toBe(3);

  // In the pane: from a post to its author, and to what else is from them.
  await gloren.press('Y', ['shift']);
  const pane = gloren.ui.getByRole('complementary', { name: 'Notebook' });
  const rows = pane.getByRole('listitem');
  const contents = pane.getByRole('combobox', { name: 'Table of contents' });
  const chosen = () =>
    contents.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.textContent);
  await expect(rows).toHaveText([/^Three@foobar/, /^Two@mara/, /^One@foobar/]);
  await expect(rows.first().locator('img')).toHaveAttribute('src', /^data:image\/gif/);
  await rows.first().getByRole('button').click();
  await pane.getByRole('button', { name: '@foobar' }).click();
  await expect.poll(chosen).toBe(`Foo Lamps (foobar), ${site.host} (2)`);
  const person = (name: string) => gloren.ui.getByRole('region', { name, exact: true });
  await expect(person('Foo Lamps')).toContainText('2 notes');
  await expect(rows).toHaveText([/^Three/, /^One/]);
  await person('Foo Lamps')
    .getByRole('textbox', { name: 'Your words' })
    .fill('Sold me the lantern in the hall');
  await expect
    .poll(() => text('people/x.com/foobar.md'))
    .toMatch(/# Foo Lamps\n\nSold me the lantern in the hall\n\n<!-- gloren/);
  await person('Foo Lamps').getByRole('button', { name: 'Open the profile' }).click();
  await gloren.page(`${site.url}/foobar`);
  await contents.selectOption('person:x.com/person/mara');
  await expect(person('Mara Dusk')).toContainText('1 note');
  await expect(rows).toHaveText([/^Two/]);
  // Words find the people themselves, too.
  await contents.selectOption('all');
  await pane.getByRole('searchbox').fill('lantern');
  await expect(rows).toHaveText([/^Foo Lamps/]);
  await rows.getByRole('button').click();
  await expect(rows).toHaveCount(2);

  // The whole notebook can do the same.
  await pane.getByRole('button', { name: 'Close notebook' }).click();
  await ask('run', 'notebook');
  const list = gloren.ui.getByRole('region', { name: 'Notes', exact: true });
  await list.getByRole('button', { name: /^Two/ }).click();
  await gloren.ui
    .getByRole('article', { name: 'Two' })
    .getByRole('button', { name: '@mara' })
    .click();
  await expect(person('Mara Dusk')).toContainText('1 note');
  await expect(list.getByRole('listitem')).toHaveCount(1);

  // Who only came along with a post goes with it, but not whom the person wrote about.
  const [two] = await notes({ person: 'x.com/person/mara' });
  await ask('removeNote', two?.id);
  await expect(list).toContainText('No note fits this.');
  expect(files().filter((file) => file.startsWith('people/'))).toEqual(['people/x.com/foobar.md']);
  await list.getByRole('combobox', { name: 'Person' }).selectOption({ label: 'Everybody' });
  for (const note of await notes()) await ask('removeNote', note.id);
  expect(files().filter((file) => !file.startsWith('pictures/'))).toEqual([
    'README.md',
    'people/x.com/foobar.md',
  ]);
  await list.getByRole('searchbox').fill('foobar');
  await list.getByRole('listitem').getByRole('button').click();
  await answerDialogs([0]);
  await person('Foo Lamps').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(person('Foo Lamps')).toHaveCount(0);
  expect(files()).toEqual(['README.md']);
});

test('leads to the profile of somebody, also from a post of before', async () => {
  // Nothing is known about who wrote these but what their notes say.
  const by = (id: string, kind: string, author: string) =>
    `---\nid: ${id}\nkind: ${kind}\nsource: "https://x.com/a"\ntitle: ${author}\nauthor: ${author}\n---\n`;
  await mkdir(join(place(), 'old'), { recursive: true });
  await writeFile(join(place(), 'old', '1.md'), by('x.com/post/1', 'post', 'foobar'));
  await writeFile(join(place(), 'old', '2.md'), by('x.com/page/2', 'page', 'Mara Dusk'));
  await writeFile(join(place(), 'old', '3.md'), by('other.example/post/3', 'post', 'keeper'));
  await beginOnX();
  await visit('/next');
  await gloren.press('Y', ['shift']);
  const pane = gloren.ui.getByRole('complementary', { name: 'Notebook' });
  const contents = pane.getByRole('combobox', { name: 'Table of contents' });
  const profile = pane.getByRole('button', { name: 'Open the profile' });
  const person = (name: string) => pane.getByRole('region', { name, exact: true });
  await contents.selectOption('person:x.com/person/foobar');
  await profile.click();
  await gloren.page(`${site.url}/foobar`);
  await expect.poll(async () => (await gloren.state()).tabs.length).toBe(2);
  // An article only has a full name, and not every site is known.
  await contents.selectOption('person:x.com/person/MaraDusk');
  await expect(person('Mara Dusk')).toContainText('1 note');
  await expect(profile).toHaveCount(0);
  await contents.selectOption('person:other.example/person/keeper');
  await expect(person('keeper')).toContainText('1 note');
  await expect(profile).toHaveCount(0);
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
  await expect.poll(() => files()).toContain('people/x.com/foobar.md');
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

test('is beside the page, and starts with what is from its site', async () => {
  await start();
  const pane = gloren.ui.getByRole('complementary', { name: 'Notebook' });
  const contents = pane.getByRole('combobox', { name: 'Table of contents' });
  const chosen = () =>
    contents.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.textContent);
  const rows = pane.getByRole('listitem');
  /** The same pages, for Gloren of another site. */
  const elsewhere = site.host.replace('127.0.0.1', 'localhost');

  await visit('/article');
  await gloren.press('Y', ['shift']);
  await expect.poll(chosen).toBe(`This site: ${site.host} (0)`);
  await expect(pane).toContainText('Nothing yet.');
  await pane.getByRole('button', { name: 'Remember this page' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('This page');
  await expect(pane.getByRole('button', { name: 'Remember this page' })).toHaveCount(0);
  await expect.poll(chosen).toBe(`This site: ${site.host} (1)`);

  // A note opens in its place. A new one, too, and then Back leads to the list.
  await rows.getByRole('button').click();
  const note = pane.getByRole('article', { name: 'Article' });
  await expect(note).toContainText('Remembered today');
  await note.getByRole('textbox', { name: 'Your words' }).fill('Read this again');
  await expect.poll(async () => (await notes({ kind: 'page' }))[0]?.own).toBe('Read this again');
  await pane.getByRole('button', { name: 'New note' }).click();
  await pane.getByRole('textbox', { name: 'Title' }).fill('Shopping');
  await pane.getByRole('textbox', { name: 'Note', exact: true }).fill('Two lamps');
  await expect.poll(async () => (await notes({ kind: 'note' }))[0]?.own).toBe('Two lamps');
  await pane.getByRole('button', { name: 'Back to the list' }).click();
  await expect.poll(chosen).toBe('Your own notes (1)');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Shopping');
  await contents.selectOption('here');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Read this again');

  // It goes along to another site. That has nothing yet, so all is there.
  await gloren.go(`${elsewhere}/article`);
  await expect.poll(chosen).toBe(`This site: ${elsewhere} (0)`);
  await expect(pane).toContainText(`Nothing from ${elsewhere} yet.`);
  await expect(rows).toHaveCount(2);
  await expect(rows.getByText('This page')).toHaveCount(0);
  await pane.getByRole('searchbox').fill('lamps');
  await expect(rows).toHaveCount(1);
  await pane.getByRole('searchbox').fill('');

  // A chosen place stays, wherever the person goes.
  await contents.selectOption({ label: 'Your own notes (1)' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Shopping');
  await visit('/article');
  await expect.poll(chosen).toBe('Your own notes (1)');
  await expect(rows).toContainText('Shopping');
  await contents.selectOption({ label: `${site.host} (1)` });
  await expect(rows).toContainText('Read this again');

  // The page of a note opens in a tab of its own. What was in front stays, as when it is pinned.
  await rows.getByRole('button').click();
  await visit('/next');
  await button('Pin this page').click();
  const tabs = async () => {
    const { tabs, activeId } = await gloren.state();
    return tabs.map(({ id, url, pin }) => [new URL(url).pathname, pin !== null, id === activeId]);
  };
  await pane.getByRole('button', { name: 'Open the page' }).click();
  await expect.poll(tabs).toEqual([
    ['/next', true, false],
    ['/article', false, true],
  ]);
  // Only an empty tab makes room for it.
  await button('New tab').click();
  await pane.getByRole('button', { name: 'Open the page' }).click();
  await expect.poll(tabs).toEqual([
    ['/next', true, false],
    ['/article', false, false],
    ['/article', false, true],
  ]);

  // The whole notebook opens with the same note.
  await pane.getByRole('button', { name: 'Open the whole notebook' }).click();
  await expect(gloren.ui.getByRole('main').getByRole('article', { name: 'Article' })).toContainText(
    'Remembered today',
  );
  await expect.poll(chosen).toBe(`${site.host} (1)`);
  await contents.selectOption({ label: 'Everything (2)' });
  await expect(rows).toHaveCount(2);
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

  await gloren.settings('Notebook');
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

test('has folders from elsewhere, to read and to write in', async () => {
  const blog = join(folder, 'My blog');
  await mkdir(join(blog, '2024'), { recursive: true });
  const lens = join(blog, '2024', 'lens.md');
  await writeFile(lens, '---\ntitle: Lens care\nlayout: post\n---\n\nVinegar cleans it.\n');
  await writeFile(join(blog, 'about.md'), '# About me\n\nI keep lamps.\n');
  await start();
  await gloren.settings('Notebook');
  // Whoever changes their mind has added nothing.
  await answerDialogs([1, 0, 0], blog);
  await button('Add a folder…').click();
  await expect.poll(asked).toEqual(['Add “My blog” to the notebook?']);
  expect(await notes()).toEqual([]);
  await button('Add a folder…').click();
  const card = gloren.ui.getByRole('region', { name: 'My blog' });
  await expect(card).toContainText('2 notes');
  await expect(card.getByRole('checkbox')).not.toBeChecked();
  await button('Add a folder…').click();
  await expect(gloren.ui.getByRole('alert')).toContainText('You added this folder already');

  // Beside the page, it is a folder of the notebook like any other.
  await visit('/article');
  await gloren.press('Y', ['shift']);
  const pane = gloren.ui.getByRole('complementary', { name: 'Notebook' });
  const contents = pane.getByRole('combobox', { name: 'Table of contents' });
  await contents.selectOption({ label: 'My blog / 2024 (1)' });
  await expect(pane.getByRole('listitem')).toHaveCount(1);
  await pane.getByRole('listitem').getByRole('button').click();
  const words = pane.getByRole('textbox', { name: 'Note', exact: true });
  await expect(words).toHaveValue('Vinegar cleans it.');
  await words.fill('Vinegar and water.');
  await expect
    .poll(() => readFileSync(lens, 'utf8'))
    .toBe('---\ntitle: Lens care\nlayout: post\n---\n\nVinegar and water.\n');
  await pane.getByRole('textbox', { name: 'Title' }).fill('Clean a lens');
  await pane.getByRole('textbox', { name: 'Title' }).press('Enter');
  await expect.poll(() => readFileSync(lens, 'utf8')).toContain('title: Clean a lens\nlayout');

  // A new note goes where the person is, and gets the name that they give it.
  await pane.getByRole('button', { name: 'New note' }).click();
  await expect(pane.getByRole('article', { name: 'New note' })).toBeVisible();
  await pane.getByRole('textbox', { name: 'Title' }).fill('Wicks');
  await words.fill('Trim them.');
  await expect
    .poll(() => files(blog))
    .toEqual(['2024/Wicks.md', '2024/lens.md', 'about.md'].sort());
  await expect
    .poll(() => readFileSync(join(blog, '2024', 'Wicks.md'), 'utf8'))
    .toBe('# Wicks\n\nTrim them.\n');
  await pane.getByRole('button', { name: 'Back to the list' }).click();
  await expect(pane.getByRole('listitem')).toHaveCount(2);

  // It goes out of the notebook, and nothing goes with it.
  await pane.getByRole('button', { name: 'Take it out of the notebook' }).click();
  await expect(contents.getByRole('group', { name: 'Folders' })).toHaveCount(0);
  await expect.poll(notes).toEqual([]);
  expect(files(blog)).toHaveLength(3);
  expect(existsSync(join(folder, 'bin', 'My blog'))).toBe(false);
});

test('finds what says the same in other words, once the person wants that', async () => {
  await mkdir(place(), { recursive: true });
  await writeFile(join(place(), 'Nights.md'), 'Lying awake at three again.');
  await writeFile(join(place(), 'Hall.md'), 'The lantern there is too bright.');
  await start({ GLOREN_AI: AI });
  const read = () => gloren.app.evaluate(() => Reflect.get(globalThis, 'aiTexts') as string[]);
  await gloren.go('gloren://notebook');
  const list = gloren.ui.getByRole('region', { name: 'Notes' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await gloren.ui.getByRole('searchbox', { name: 'Search the notebook' }).fill('insomnia');
  await expect(list).toContainText('No note fits this.');
  // Nothing is read before the yes, and none after a no.
  const offer = list.getByRole('button', { name: 'Also find what says the same' });
  await answerDialogs([1, 0]);
  await offer.click();
  await expect.poll(asked).toEqual(['Search the notebook by meaning, too?']);
  expect(await read()).toEqual([]);
  await offer.click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem')).toContainText('Nights');
  await expect(offer).toHaveCount(0);
  expect((await read()).join()).toContain('Lying awake');

  await gloren.settings('Notebook');
  const settings = gloren.ui.getByRole('tabpanel');
  await expect(settings).toContainText('The model has read all your notes.');
  await settings.getByRole('checkbox', { name: 'Also find notes that say the same' }).click();
  await expect.poll(() => notes({ search: 'insomnia' })).toEqual([]);
  expect(await notes({ search: 'lantern' })).toHaveLength(1);
});

test('says that searching by meaning needs AI', async () => {
  await mkdir(place(), { recursive: true });
  await writeFile(join(place(), 'Nights.md'), 'Lying awake at three again.');
  await start();
  await gloren.go('gloren://notebook');
  await expect(gloren.ui.getByRole('listitem')).toHaveCount(1);
  await answerDialogs([0]);
  await gloren.ui.getByRole('searchbox', { name: 'Search the notebook' }).fill('insomnia');
  await button('Also find what says the same in other words…').click();
  const why = 'Searching by meaning needs AI, which is off';
  await expect(gloren.ui.getByRole('region', { name: 'Notes' })).toContainText(why);
  await gloren.settings('Notebook');
  await expect(gloren.ui.getByRole('tabpanel')).toContainText(why);
  await button('Open the settings of AI').click();
  await expect(gloren.ui.getByRole('tab', { name: 'AI', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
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

  const query = { words: 'bright hall', kind: null, tag: null, author: 'mara dusk', page: null };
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

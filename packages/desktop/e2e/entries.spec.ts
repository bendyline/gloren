import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EntryQuery, KeptEntry } from '@bendyline/gloren';
import { type Locator, type Page, expect as soon, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

// The rules that Gloren ships, on pages that are made like those of the site.

test.describe.configure({ mode: 'parallel' });
const expect = soon.configure({ timeout: 20_000 });

let site: Site;
let folder: string;
let gloren: Gloren;
let toolbox: Locator;

const SITES = join(import.meta.dirname, '..', '..', 'site-data', 'src', 'sites');
async function begin(name: string): Promise<void> {
  const file = JSON.parse(readFileSync(join(SITES, `${name}.json`), 'utf8'));
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], entries }));
  gloren = await launch(folder, [], { GLOREN_SITE_DATA: own });
  toolbox = gloren.ui.getByRole('complementary', { name: 'Toolbox' });
  await gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').changeSettings({ keepVersions: true }),
  );
}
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
  return gloren.page(`${site.url}${path}`);
};
const reload = () => gloren.ui.getByRole('button', { name: 'Reload' }).click();
const openToolbox = () => gloren.ui.getByRole('button', { name: 'Toolbox', exact: true }).click();
const section = () => toolbox.getByRole('region', { name: 'Versions' });
const latest = () => toolbox.getByRole('region', { name: /^Latest (?:posts|jobs|links)$/ });
/** The size of a picture in the interface, and its colors at some points, each between 0 and 1. */
const drawn = (picture: Locator, ...points: (readonly [x: number, y: number])[]) =>
  picture.evaluate(async (element, points) => {
    const image = element as HTMLImageElement;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const canvas = new OffscreenCanvas(width, height).getContext('2d');
    canvas?.drawImage(image, 0, 0, width, height);
    const names = { red: [200, 0, 0], green: [0, 150, 0], blue: [0, 0, 200], gold: [250, 200, 0] };
    const colors = points.map(([x, y]) => {
      const at = canvas?.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data;
      const isNear = (color: number[]) =>
        color.every((value, index) => Math.abs(value - (at?.[index] ?? -99)) < 12);
      return Object.entries(names).find(([, color]) => isNear(color))?.[0] ?? String(at);
    });
    return { width, height, colors };
  }, points);
const kept = (query: Partial<EntryQuery> = {}): Promise<readonly KeptEntry[]> =>
  gloren.ui.evaluate((asked) => Reflect.get(window, 'glorenHost').getEntries(asked), {
    search: '',
    kind: null,
    before: null,
    ...query,
  });
const files = (name: string) => {
  const root = join(folder, 'data', 'profiles', 'default', 'pages', 'sites');
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith(name) && !path.includes('.new-'))
    .sort()
    .map((path) => readFileSync(join(root, path), 'utf8'));
};

// As on job-boards.greenhouse.io

type Job = readonly [id: number, title: string, place: string];
const board = (jobs: readonly Job[], { note = '', next = false } = {}) =>
  html(
    'Jobs at Lamps',
    `<main><h1>Open Roles</h1><p>${note}</p>
     <div class="job-posts--table--department"><h3 class="section-header">Lights</h3><table><tbody>
       ${jobs
         .map(
           ([id, title, place]) => `<tr class="job-post"><td class="cell">
             <a href="/lamps/jobs/${id}?gh_src=${Math.random()}" target="_top">
             <p class="body">${title}<span class="tag-container"><span class="tag-text">New</span></span></p>
             <p class="body body--metadata">${place}</p></a></td></tr>`,
         )
         .join('')}
     </tbody></table></div>
     <nav role="navigation" aria-label="Pagination">
       <button aria-label="Previous page" aria-disabled="true">‹</button>
       <button aria-label="Next page" aria-disabled="${!next}">›</button></nav></main>`,
    '<meta property="og:title" content="Lamps">',
  );
const KEEPER: Job = [1, 'Keeper', 'Seattle'];
const COOK: Job = [2, 'Cook', 'Seattle'];

test('compares the jobs of a page, and not its text', async () => {
  await begin('greenhouse.io');
  site.set('/lamps', board([KEEPER, COOK], { note: 'Seen by 12 people' }));
  const page = await visit('/lamps');
  await openToolbox();
  await expect(latest().getByRole('listitem')).toHaveText([/^KeeperSeattle/, /^CookSeattle/]);
  expect((await kept())[0]).toMatchObject({
    site: 'greenhouse.io',
    kind: 'job',
    fields: { title: 'Keeper', place: 'Seattle', team: 'Lights', company: 'Lamps' },
  });

  // Another counter, another order, and other marks in the links.
  site.set('/lamps', board([COOK, KEEPER], { note: 'Seen by 14 people' }));
  await reload();
  await page.waitForTimeout(3_000);
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  expect(files('entries.json')).toHaveLength(1);

  site.set(
    '/lamps',
    board([
      [1, 'Keeper', 'Portland'],
      [3, 'Diver', 'Seattle'],
    ]),
  );
  await reload();
  const change = section().getByText('1 new job, 1 gone, 1 changed');
  await expect(change).toBeVisible();
  await change.click();
  // One is new, one is gone, and one changed.
  await expect(section().getByRole('listitem')).toHaveText([
    'DiverSeattleLightsLamps',
    'CookSeattleLightsLamps',
    'KeeperPlace Seattle PortlandPortlandLightsLamps',
  ]);
  await expect(latest().getByRole('listitem')).toHaveCount(2);
  expect(files('changes.md')[0]).toContain('## Gone jobs (1)');
  const about = JSON.parse(files('entries.json')[1] ?? '');
  expect(about).toMatchObject({ site: 'greenhouse.io', kind: 'job', complete: true });
  expect(about.entries).toHaveLength(2);

  // The collection has what is gone, too.
  await latest().getByRole('button', { name: 'Show all 2' }).click();
  await expect(gloren.ui.getByRole('heading', { name: 'Collection' })).toBeVisible();
  await expect(gloren.ui.getByRole('searchbox')).toHaveValue(`on:${site.url}/lamps`);
  const rows = gloren.ui.locator('.gl-entry');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'Gone from its list since' })).toContainText('Cook');
  await gloren.ui.getByRole('searchbox').fill('portland');
  await expect(rows).toHaveCount(1);
  await rows.getByRole('button', { name: 'Forget' }).click();
  await expect(gloren.ui.getByText('Nothing fits this.')).toBeVisible();
});

test('calls no job gone when the list has more pages, or the rule finds nothing', async () => {
  await begin('greenhouse.io');
  site.set('/lamps', board([KEEPER, COOK], { next: true }));
  const page = await visit('/lamps');
  await openToolbox();
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  site.set('/lamps', board([KEEPER], { next: true }));
  await reload();
  await page.waitForTimeout(3_000);
  await expect.poll(async () => (await kept()).map(({ goneAt }) => goneAt)).toEqual([null, null]);
  await expect(section().getByText(/gone/)).toHaveCount(0);

  // The site is built anew.
  const lines = '<main><h1>Open Roles</h1><ul><li>Keeper</li><li>Cook</li></ul></main>';
  site.set('/lamps', html('Jobs at Lamps', lines));
  await reload();
  await expect(latest()).toContainText('Gloren finds no jobs here any more.');
  expect(await kept()).toHaveLength(2);
  expect((await kept()).every(({ goneAt }) => goneAt === null)).toBe(true);
});

test('keeps the old version when a page changes only at the second look', async () => {
  await begin('greenhouse.io');
  site.set('/lamps', board([KEEPER]));
  await visit('/lamps');
  await expect.poll(() => files('page.md').length).toBe(1);
  // The first look finds what was there before. A moment later there is more.
  const later = board([KEEPER]).replace(
    '</main>',
    `</main><script>setTimeout(() => {
       const row = document.querySelector('.job-post').cloneNode(true);
       row.querySelector('a').href = '/lamps/jobs/9';
       row.querySelector('p').textContent = 'Painter';
       document.querySelector('tbody').append(row);
     }, 6000);</script>`,
  );
  site.set('/lamps', later);
  await reload();
  await expect.poll(() => files('page.md').length, { timeout: 30_000 }).toBe(2);
  expect(files('changes.md')[0]).toContain(
    '## New jobs (1)\n\n- [Painter](/lamps/jobs/9), Seattle',
  );
});

test('checks a page by its entries', async () => {
  await begin('greenhouse.io');
  await gloren.ui.evaluate(() =>
    Reflect.get(window, 'glorenHost').changeSettings({ keepVersions: false }),
  );
  site.set('/lamps', board([KEEPER, COOK]));
  await visit('/lamps');
  await openToolbox();
  await section().getByLabel('Check this page for me').selectOption('24');
  await expect(section()).toContainText('No change so far.');
  const check = () => section().getByRole('button', { name: 'Check now' }).click();

  // Once without any is more likely a failure than a company that closed.
  site.set('/lamps', html('Jobs at Lamps', '<main><h1>Open Roles</h1><p>One moment…</p></main>'));
  await check();
  await expect(section()).toContainText('Most of its text was missing.');
  site.set('/lamps', board([KEEPER], { note: 'Seen by 12 people' }));
  await check();
  await expect(section().getByText('1 job gone')).toBeVisible();
});

// As on x.com

interface Post {
  readonly id: string;
  readonly author: string;
  readonly text: string;
  readonly more?: string;
  readonly at?: string;
  readonly color?: string;
}
const AT = '2026-12-24T10:00:00.000Z';
const signedIn = ({ id, author, text, more = '', at = AT, color = 'none' }: Post) => `
  <article data-testid="tweet" style="background: ${color}"><div data-testid="User-Name">
    <a href="/${author}"><span>${author} Lamps</span></a><a href="/${author}"><span>@${author}</span></a>
    <a href="/${author}/status/${id}" aria-label="2 hours ago"><time datetime="${at}">2h</time></a></div>
  <div data-testid="tweetText" style="white-space: pre-wrap"><span>${text}</span><img alt="🎄" width="16" src="/icon.png"></div>
  ${more}
  <div role="group" aria-label="3 replies, 21 likes, 9184 views">
    <button data-testid="reply" aria-label="3 Replies. Reply"></button>
    <button data-testid="like" aria-label="1.2K Likes. Like"></button>
    <a href="/${author}/status/${id}/analytics" aria-label="9184 views. View post analytics">9K</a></div></article>`;
const quote = `<div role="link" tabindex="0"><div data-testid="User-Name"><span>Somebody</span><span>@somebody</span></div>
  <time datetime="2020-01-01T00:00:00.000Z">2020</time><div data-testid="tweetText">What was said before</div></div>`;
const advertisement = `<article data-testid="tweet"><div data-testid="User-Name"><a href="/shop">Shop</a></div>
  <div data-testid="tweetText">Buy lamps</div><span>Ad</span></article>`;

/** A timeline that holds only a few posts at a time, and an app that changes pages without loading one. */
const timeline = (posts: readonly Post[]) =>
  html(
    'Home',
    `<main id="list"></main><button id="down">Down</button><script>
       const posts = ${JSON.stringify([...posts.map(signedIn)]).replace(/<\//g, '<\\/')};
       let at = 0;
       const show = () => { list.innerHTML = posts.slice(at, at + 3).join('') + ${JSON.stringify(advertisement).replace(/<\//g, '<\\/')}; };
       down.onclick = () => { at += 3; show(); };
       addEventListener('open-post', () => {
         history.pushState(null, '', '/foobar/status/107');
         setTimeout(() => { list.innerHTML = posts[6]; }, 50);
       });
       show();
     </script>`,
  );

test('collects the posts that pass by, also those that leave the page again', async () => {
  await begin('x.com');
  const posts = Array.from({ length: 12 }, (_, index) => ({
    id: `${101 + index}`,
    author: index % 2 === 0 ? 'foobar' : 'mara',
    text: `Post ${index + 1}\nwith a second line`,
    ...(index === 1 ? { more: quote } : {}),
  }));
  site.set('/home', timeline(posts));
  const page = await visit('/home');
  await expect.poll(async () => (await kept()).length).toBe(3);
  await page.getByRole('button', { name: 'Down' }).click();
  // Long enough to be seen, and gone before anybody asks.
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Down' }).click();
  await page.waitForTimeout(700);
  await page.evaluate(() => dispatchEvent(new Event('open-post')));
  await expect.poll(async () => (await kept()).length).toBe(9);

  const [first] = await kept({ search: 'by:@foobar "Post 1' }).then(() =>
    kept({ search: 'by:foobar' }),
  );
  expect(first?.fields).toEqual({
    url: `${site.url}/foobar/status/${first?.fields.url?.toString().split('/').at(-1)}`,
    author: 'foobar',
    name: 'foobar Lamps',
    text: expect.stringMatching(/^Post \d+\nwith a second line🎄$/),
    at: Date.parse(AT),
    replies: 3,
    likes: 1200,
    views: 9184,
  });
  expect(await kept({ search: 'by:foobar' })).toHaveLength(5);
  const quoting = (await kept({ search: 'by:mara' })).filter(({ fields }) => fields.quoted);
  expect(quoting.map(({ fields }) => fields)).toMatchObject([
    { author: 'mara', quotes: 'somebody', quoted: 'What was said before' },
  ]);
  // Neither the post that another one quotes, nor what is only an advertisement.
  expect(await kept({ search: 'before' })).toHaveLength(0);
  expect(await kept({ search: 'lamps', kind: 'post' })).toHaveLength(9);
  expect(await kept({ search: 'buy' })).toHaveLength(0);

  // One click shows all by the same person.
  await gloren.go('gloren://collection');
  const rows = gloren.ui.locator('.gl-entry');
  await expect(rows).toHaveCount(9);
  await rows.getByRole('button', { name: '@mara' }).first().click();
  await expect(gloren.ui.getByRole('searchbox')).toHaveValue('by:@mara');
  await expect(rows).toHaveCount(4);
});

test('says what is new on a timeline, whatever came in between', async () => {
  await begin('x.com');
  // Signed out, X is built in another way, and the time is only in the number of the post.
  const post = (id: string, text: string) => `<article role="none">
    <div id="p${id}-author"><a href="/electronjs"><span>Electron</span></a></div>
    <a id="p${id}-time" href="/electronjs/status/${id}">Nov 21, 2024</a><div id="p${id}-text">${text}</div>
    <div role="group"><span data-engagement-action="like"><button aria-label="21 Likes. Like"></button></span></div></article>`;
  const profile = (...texts: string[]) => html('Electron', `<main>${texts.join('')}</main>`);
  const one = post('1859713973182136372', 'One');
  const two = post('1859713973182136999', 'Two');
  site.set('/electronjs', profile(one, two));
  await visit('/electronjs');
  await openToolbox();
  await expect(latest().getByRole('button', { name: 'Show all 2' })).toBeVisible();
  expect((await kept({ search: 'one' }))[0]?.fields).toEqual({
    url: `${site.url}/electronjs/status/1859713973182136372`,
    author: 'electronjs',
    name: 'Electron',
    text: 'One',
    at: Date.parse('2024-11-21T21:42:17.678Z'),
    likes: 21,
  });
  site.set('/electronjs', profile(post('1959713973182136372', 'Three'), one));
  await reload();
  // The second one is only further down now.
  await expect(section().getByText('1 new post', { exact: true })).toBeVisible();
});

const RED = 'rgb(200, 0, 0)';
const GREEN = 'rgb(0, 150, 0)';
const BLUE = 'rgb(0, 0, 200)';
const hour = (hour: number) => `2026-12-24T0${hour}:00:00.000Z`;
/** A post far from the corner, each in a place of its own, below a bar that stays and beside a column. */
const profileOf = (posts: readonly Post[]) =>
  html(
    'Mara',
    `<header>Lamps</header><nav>Menu</nav><main><div class="list">${posts
      .map(
        (post, index) =>
          `<div class="cell" style="transform: translateY(${index * 320}px)"><div class="card">${signedIn(post)}</div></div>`,
      )
      .join('')}</div></main>`,
    `<style>
       html { background: rgb(250, 200, 0); } body { margin: 0; min-width: 1100px; display: flex; }
       header { position: fixed; inset: 0 0 auto; height: 70px; background: black; z-index: 9; }
       nav { width: 300px; background: black; } main { width: 600px; padding: 90px 40px; opacity: 0.9; }
       .list { position: relative; height: 4000px; overflow: hidden; }
       .cell { position: absolute; width: 100%; } .card { display: flex; padding: 9px; border: 3px solid black; }
       article { flex: 1; margin: 20px; min-height: 120px; padding: 10px; }
       article .lamp { display: block; width: 100%; height: 90px; }
     </style>`,
  );
const LAMP = '<img class="lamp" src="/lamp" loading="lazy" alt="">';
const PROFILE: readonly Post[] = [
  { id: '900', author: 'mara', text: 'Pinned', at: '2020-01-01T00:00:00.000Z' },
  { id: '903', author: 'mara', text: 'Red', at: hour(3), color: RED },
  { id: '902', author: 'mara', text: 'Green', at: hour(2), color: GREEN, more: LAMP },
  { id: '901', author: 'mara', text: 'Blue', at: hour(1), color: BLUE },
];

test('shows posts as they looked, also one that is gone', async () => {
  await begin('x.com');
  site.set(
    '/lamp',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="999" height="999" fill="rgb(250,200,0)"/></svg>',
    {
      headers: { 'Content-Type': 'image/svg+xml' },
    },
  );
  site.set('/mara', profileOf(PROFILE));
  await visit('/mara');
  await openToolbox();
  await expect(latest().getByRole('listitem')).toHaveText([/^Red/, /^Green/, /^Blue/]);
  await expect(section().getByText('First version', { exact: true })).toBeVisible();
  const before = site.requests.length;
  await latest().getByRole('button', { name: 'Show them as on the page' }).click();
  const pictures = latest().getByRole('img');
  await expect(pictures).toHaveCount(3);
  await expect(pictures.nth(1)).toHaveAttribute('alt', /^Green/);
  const corners = [
    [0.01, 0.02],
    [0.99, 0.02],
    [0.01, 0.98],
    [0.99, 0.98],
  ] as const;
  const edges = [
    [0.05, 0.1],
    [0.95, 0.1],
    [0.05, 0.9],
    [0.95, 0.9],
  ] as const;
  const four = (color: string) => Array(4).fill(color);
  // A little of the page around it, and none of what else was there.
  expect(await drawn(pictures.nth(0), ...corners, ...edges)).toEqual({
    width: 360,
    height: 164,
    colors: [...four('gold'), ...four('red')],
  });
  const green = await drawn(pictures.nth(1), ...edges, [0.5, 0.5]);
  expect(green.colors).toEqual([...four('green'), 'gold']);
  expect((await drawn(pictures.nth(2), ...edges)).colors).toEqual(four('blue'));
  // All of it came from the copy.
  expect(site.requests).toHaveLength(before);

  const fourth: Post = { id: '904', author: 'mara', text: 'Fourth', at: hour(4) };
  const now = [PROFILE[0], fourth, PROFILE[1], PROFILE[3]];
  site.set('/mara', profileOf(now.filter((post) => post !== undefined)));
  await reload();
  const change = section().getByText('1 new post, 1 gone', { exact: true });
  await expect(change).toBeVisible();
  await change.click();
  const items = section().getByRole('listitem');
  await expect(items).toHaveCount(2);
  await items.nth(1).scrollIntoViewIfNeeded();
  await expect(items.nth(0).getByRole('img')).toHaveAttribute('alt', /^Fourth/);
  await expect(items.nth(1).getByRole('img')).toHaveAttribute('alt', /^Green/);
  expect((await drawn(items.nth(1).getByRole('img'), ...edges)).colors).toEqual(four('green'));
  await expect(latest().getByRole('img')).toHaveCount(3);
  expect(await kept({ search: 'green' })).toMatchObject([{ goneAt: expect.any(Number) }]);

  // The collection has more room for them.
  await latest().getByRole('button', { name: 'Show all 4' }).click();
  const all = gloren.ui.locator('.gl-entry');
  await expect(all).toHaveCount(5);
  for (const row of await all.all()) {
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByRole('img')).toBeVisible();
  }
  expect(await drawn(all.filter({ hasText: 'Gone' }).getByRole('img'), ...edges)).toMatchObject({
    width: 600,
    colors: four('green'),
  });
  await gloren.ui.getByLabel('Show them as they looked on their page').click();
  await expect(all.getByRole('img')).toHaveCount(0);

  // The window that draws them must not keep Gloren open.
  await gloren.app.evaluate(({ BaseWindow }) => {
    BaseWindow.getAllWindows()
      .find((one) => one.isVisible())
      ?.close();
  });
  // On a Mac, Gloren stays open without a window.
  if (process.platform === 'darwin') {
    const windows = () =>
      gloren.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);
    await expect.poll(windows).toBe(0);
    await gloren.close();
  }
  await gloren.gone;
});

test('reads links in rows that belong together', async () => {
  await begin('news.ycombinator.com');
  const row = (id: number, title: string) => `
    <tr class="athing submission" id="${id}" style="background: ${GREEN}"><td><span class="rank">1.</span></td><td>
      <span class="titleline"><a href="https://lamps.example/${id}">${title}</a><span> (lamps.example)</span></span></td></tr>
    <tr style="background: ${BLUE}"><td></td><td class="subtext"><span class="subline"><span class="score">1,854 points</span> by
      <a href="user?id=mara">mara</a> <span class="age" title="2026-12-24T10:00:00"><a href="item?id=${id}">2 hours ago</a></span>
      | <a href="hide?id=${id}">hide</a> | <a href="item?id=${id}">360&nbsp;comments</a></span></td></tr>`;
  const list = `<table><tbody>${row(1, 'Lamps')}${row(2, 'More lamps')}</tbody></table>`;
  site.set('/', html('News', list));
  site.set('/item', html('News', list));
  await visit('/');
  await expect.poll(async () => (await kept()).length).toBe(2);
  expect((await kept())[0]?.fields).toEqual({
    url: 'https://lamps.example/1',
    title: 'Lamps',
    author: 'mara',
    at: Date.parse(AT),
    discussion: `${site.url}/item?id=1`,
    points: 1854,
    comments: 360,
  });
  const [first] = await kept();
  const ask = (page: Page) =>
    page.evaluate(
      (id) => Reflect.get(window, 'glorenHost').getEntryPicture(id, null, 'narrow'),
      first?.id,
    );
  expect(await ask(gloren.ui)).toMatch(/^data:image\/jpeg;base64,/);
  await openToolbox();
  await latest().getByRole('button', { name: 'Show them as on the page' }).click();
  const picture = latest().getByRole('img', { name: 'Lamps', exact: true });
  // Both rows of it, and only those.
  expect((await drawn(picture, [0.93, 0.3], [0.93, 0.7])).colors).toEqual(['green', 'blue']);

  // Private windows neither add to the collection nor show it.
  await gloren.ui.evaluate(() => Reflect.get(window, 'glorenHost').run('new-private-window'));
  await expect
    .poll(() => gloren.app.windows().filter((one) => one.url().startsWith('app://')).length)
    .toBe(2);
  const hidden = gloren.app.windows().findLast((one) => one.url().startsWith('app://')) as Page;
  const query = { search: '', kind: null, before: null };
  expect(
    await hidden.evaluate((asked) => Reflect.get(window, 'glorenHost').getEntries(asked), query),
  ).toEqual([]);
  expect(await ask(hidden)).toBeNull();
});

test('collects nothing where the person does not want it', async () => {
  await begin('x.com');
  site.set('/home', timeline([{ id: '101', author: 'mara', text: 'One' }]), {
    headers: { 'Cache-Control': 'no-store' },
  });
  const page = await visit('/home');
  await openToolbox();
  await expect(section()).toContainText('asks browsers not to store its pages');
  await page.waitForTimeout(6_000);
  expect(await kept()).toEqual([]);
  await section().getByRole('button', { name: 'Keep them anyway' }).click();
  await expect.poll(async () => (await kept()).length).toBe(1);
  await section().getByRole('button', { name: 'Do not keep this site' }).click();
  await page.evaluate(() => {
    const [post] = document.querySelectorAll('article');
    const other = post?.cloneNode(true) as Element;
    other.querySelector('a:has(time)')?.setAttribute('href', '/mara/status/102');
    post?.after(other);
  });
  await page.waitForTimeout(6_000);
  expect(await kept()).toHaveLength(1);
});

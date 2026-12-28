import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EntryQuery, KeptEntry } from '@bendyline/gloren';
import { type Page, expect as soon, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

// What search engines find, and what their AI says, on pages that are made like theirs.

test.describe.configure({ mode: 'parallel' });
const expect = soon.configure({ timeout: 20_000 });

let site: Site;
let folder: string;
let gloren: Gloren;

const SITES = join(import.meta.dirname, '..', '..', 'site-data', 'src', 'sites');
async function begin(name: string): Promise<void> {
  const file = JSON.parse(readFileSync(join(SITES, `${name}.json`), 'utf8'));
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], entries }));
  gloren = await launch(folder, [], { GLOREN_SITE_DATA: own });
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
const kept = (query: Partial<EntryQuery> = {}): Promise<readonly KeptEntry[]> =>
  gloren.ui.evaluate((asked) => Reflect.get(window, 'glorenHost').getEntries(asked), {
    search: '',
    kind: null,
    before: null,
    ...query,
  });
const fieldsOf = async (kind: 'result' | 'answer') =>
  (await kept({ kind })).map(({ fields }) => fields);
const files = (name: string) => {
  const root = join(folder, 'data', 'profiles', 'default', 'pages', 'sites');
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith(name) && !path.includes('.new-'))
    .sort()
    .map((path) => readFileSync(join(root, path), 'utf8'));
};

// As on www.google.com, as far as that is known from what others wrote about it.

const found = (url: string, title: string, name: string, text: string) => `
  <div class="MjjYud"><div class="g vt6azd tF2Cxc asEBEc">
    <div class="yuRUbf"><a href="${url}"><h3 class="LC20lb">${title}</h3>
      <span class="VuuXrf">${name}</span><cite>${url}</cite></a></div>
    <div data-sncf="1"><div class="VwiC3b"><span>${text}</span>
      <a href="${url}#:~:text=light">Read more</a></div></div></div></div>`;
const overview = (text: string) => `<div id="m-x-content"><strong>AI Overview</strong>
  <div data-container-id="main-col"><div class="Y3BBE">${text}
    <button jsname="HtgYJd">Wiktionary +3</button></div>
    <ul><li><b>Linguistic root:</b> from Proto-West Germanic</li></ul></div>
  <div role="button">Show more</div></div>`;
const google = (answer: string, ...results: string[]) =>
  html(
    'gloren - Google Search',
    `<div id="tads"><div class="vt6azd asEBEc"><a href="https://ads.example/"><h3>Buy</h3></a></div></div>
     ${answer}<div id="rso">${results.join('')}
       <div><h2>Images</h2><a href="/search?udm=2"><img alt="A lamp" src="/icon.png"></a></div>
       <div class="related-question-pair" data-q="Why?"><div class="vt6azd asEBEc">
         <a href="https://why.example/"><h3>Why</h3></a></div></div></div>`,
  );
const WIKTIONARY = found(
  'https://en.wiktionary.org/wiki/gloren',
  'gloren',
  'Wiktionary',
  'To <em>glow</em>, to shine.',
);
const shop = (tag: string) =>
  found(`https://lamps.example/gloren?srsltid=${tag}`, 'Gloren lamps', 'Lamps', 'Ten in a pack.');

test('keeps the results of a search and the answer of its AI, each on its own', async () => {
  await begin('google.com');
  const first = '/search?q=gloren&sxsrf=1';
  site.set('/search', google(overview('<b>Gloren</b> means to glow.'), WIKTIONARY, shop('a')));
  const page = await visit(first);
  await expect.poll(async () => (await kept()).length).toBe(3);
  expect(await fieldsOf('result')).toEqual([
    {
      url: 'https://en.wiktionary.org/wiki/gloren',
      title: 'gloren',
      name: 'Wiktionary',
      text: 'To glow, to shine.',
    },
    {
      url: 'https://lamps.example/gloren?srsltid=a',
      title: 'Gloren lamps',
      name: 'Lamps',
      text: 'Ten in a pack.',
    },
  ]);
  const answer = {
    url: `${site.url}${first}`,
    title: 'gloren',
    text: 'Gloren means to glow.\n\nLinguistic root: from Proto-West Germanic',
  };
  expect(await fieldsOf('answer')).toEqual([answer]);
  await expect.poll(() => files('entries.json').length).toBe(1);
  expect(JSON.parse(files('entries.json')[0] ?? '')).toMatchObject({
    kind: 'result',
    beside: [{ kind: 'answer', entries: [{ id: 'gloren', ...answer }] }],
  });

  // Side by side in the toolbox and in the collection, as text and as it looked.
  await gloren.ui.getByRole('button', { name: 'Toolbox', exact: true }).click();
  const latest = gloren.ui.getByRole('region', { name: 'Latest results' });
  await expect(latest.getByRole('listitem')).toHaveText([
    /^Gloren means to glow\.[\s\S]*AI, asked for “gloren”$/,
    /^glorenTo glow, to shine\.en\.wiktionary\.orgWiktionary$/,
    /^Gloren lamps/,
  ]);
  const [said] = await kept({ kind: 'answer' });
  const picture = await gloren.ui.evaluate(
    (id) => Reflect.get(window, 'glorenHost').getEntryPicture(id, null, 'narrow'),
    said?.id,
  );
  expect(picture).toMatch(/^data:image\/jpeg;base64,/);

  // The AI says it in other words, and the shop has another tag. That is no change.
  site.set('/search', google(overview('It is an old word for glowing.'), WIKTIONARY, shop('b')));
  await gloren.ui.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(async () => (await fieldsOf('answer'))[0]?.text).toMatch(/^It is an old word/);
  await page.waitForTimeout(1_000);
  expect(files('page.md')).toHaveLength(1);
  // The same words lead to the same answer, whatever else is in the address.
  await visit('/search?q=gloren&sxsrf=2');
  await expect.poll(() => files('page.md').length).toBe(2);
  expect(await kept()).toHaveLength(3);
  await visit('/search?q=glow');
  await expect.poll(async () => (await fieldsOf('answer')).length).toBe(2);
  expect(await fieldsOf('result')).toHaveLength(2);

  await latest.getByRole('button', { name: 'Show all 3' }).click();
  const rows = gloren.ui.locator('.gl-entry');
  await expect(rows).toHaveCount(3);
  await gloren.ui.getByRole('searchbox').fill('');
  await gloren.ui.getByLabel('Kind').selectOption('answer');
  await expect(rows).toHaveCount(2);
});

test('waits for an answer that is written while one looks', async () => {
  await begin('google.com');
  // An empty place first, then word by word, with more once the person asks for it.
  const writing = `<script>
    const words = 'Gloren means to glow'.split(' ');
    let text;
    setTimeout(() => {
      document.querySelector('#m-x-content').innerHTML = '<div data-rl="1"><p></p></div>';
      text = document.querySelector('#m-x-content p').appendChild(new Text(''));
      const timer = setInterval(() => {
        text.data += (text.data && ' ') + words.shift();
        if (words.length === 0) clearInterval(timer);
      }, 300);
    }, 4000);
    addEventListener('click', () => { text.data += ', and to shine'; });</script>`;
  const empty = '<div id="m-x-content"></div>';
  site.set('/search', google(empty, WIKTIONARY).replace('</body>', `${writing}</body>`));
  const page = await visit('/search?q=gloren');
  await expect.poll(async () => (await fieldsOf('result')).length).toBe(1);
  expect(await fieldsOf('answer')).toEqual([]);
  await expect.poll(async () => (await fieldsOf('answer'))[0]?.text).toBe('Gloren means to glow');
  await page.getByText('Gloren means to glow').click();
  await expect
    .poll(async () => (await fieldsOf('answer'))[0]?.text)
    .toBe('Gloren means to glow, and to shine');
});

// As on www.bing.com. What its AI says is from what others wrote about it.

test('finds where the links of Bing really lead', async () => {
  await begin('bing.com');
  const packed = (url: string) => `a1${Buffer.from(url).toString('base64url')}`;
  const result = (u: string, title: string, caption: string) => `
    <li class="b_algo"><div class="b_tpcn"><a class="tilk" href="/ck/a?!&amp;&amp;p=1&amp;u=${u}">
      <div class="tptt">Lamps</div><cite>https://lamps.example › …</cite></a></div>
      <h2><a href="/ck/a?!&amp;&amp;p=${Math.random()}&amp;u=${u}&amp;ntb=1">${title}</a></h2>
      <div class="b_caption">${caption}</div></li>`;
  const long = `https://lamps.example/${'very-'.repeat(60)}long?name=Lämpchen&page=1`;
  site.set(
    '/search',
    html(
      'lamps - Search',
      `<ol id="b_results"><li class="b_ans"><div class="b_genserp_container"><h2>Lamps</h2><p>They glow<a class="gs_sup_cit">1</a>.</p>
         <button>More</button></div></li>
       <li class="b_ad"><h2><a href="https://ads.example/">Buy lamps</a></h2></li>
       ${result(packed(long), 'All lamps', '<p><span class="news_dt">2 days ago</span>&nbsp;· Every one. <a class="b_algoReadMore" href="#">Read more</a></p>')}
       ${result(packed('https://lamps.example/new'), 'New lamps', '<acf-text data-variant="BodyMd">From today.</acf-text>')}
       ${result('nonsense', 'Broken', '<p>Nowhere</p>')}</ol>`,
    ),
  );
  await visit('/search?q=lamps');
  await expect.poll(async () => (await kept()).length).toBe(3);
  expect(await fieldsOf('result')).toEqual([
    { url: long, title: 'All lamps', name: 'Lamps', text: 'Every one.' },
    { url: 'https://lamps.example/new', title: 'New lamps', name: 'Lamps', text: 'From today.' },
  ]);
  expect((await fieldsOf('answer'))[0]).toMatchObject({
    title: 'lamps',
    text: 'Lamps\n\nThey glow.',
  });
});

// As on duckduckgo.com

test('reads DuckDuckGo, also what comes when one asks for more', async () => {
  await begin('duckduckgo.com');
  const result = (path: string) => `<li><article data-testid="result">
    <div role="menu" aria-hidden="true"><p>lamps.example</p></div>
    <div><p>Lamps</p><a href="https://lamps.example/${path}" data-testid="result-extras-url-link"><p>https://lamps.example</p></a></div>
    <h2><a href="https://lamps.example/${path}" data-testid="result-title-a"><span>Lamps ${path}</span></a></h2>
    <div data-result="snippet"><span><span>Dec 5, 2026</span><span>All about <b>${path}</b></span></span></div></article></li>`;
  site.set(
    '/',
    html(
      'lamps at DuckDuckGo',
      `<div><div data-testid="duckassist-answer-content"><p>Lamps glow.</p><span><a href="https://a.example/">A source</a></span></div>
         <button>More</button></div>
       <article data-testid="ad"><h2><a href="/y.js?ad" data-testid="result-title-a">Buy</a></h2></article>
       <ol>${result('one')}${result('two')}</ol>
       <button id="more" onclick="document.querySelector('ol').insertAdjacentHTML('beforeend', '${result('three').replace(/"/g, '&quot;').replace(/\n\s*/g, '')}')">More results</button>`,
    ),
  );
  const page = await visit('/?q=lamps&ia=web');
  await expect.poll(async () => (await fieldsOf('result')).length).toBe(2);
  expect((await fieldsOf('result'))[0]).toEqual({
    url: 'https://lamps.example/one',
    title: 'Lamps one',
    name: 'Lamps',
    text: 'All about one',
  });
  expect((await fieldsOf('answer'))[0]).toMatchObject({ title: 'lamps', text: 'Lamps glow.' });
  await page.getByRole('button', { name: 'More results' }).click();
  await expect.poll(async () => (await fieldsOf('result')).length).toBe(3);
});

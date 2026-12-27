import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account, EntryQuery, KeptEntry } from '@bendyline/gloren';
import { type Page, expect as soon, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

// Whom a post answers, and who the person is.

test.describe.configure({ mode: 'parallel' });
const expect = soon.configure({ timeout: 20_000 });

let site: Site;
let folder: string;
let gloren: Gloren;

const SITES = join(import.meta.dirname, '..', '..', 'site-data', 'src', 'sites');
const shipped = (name: string) => JSON.parse(readFileSync(join(SITES, `${name}.json`), 'utf8'));
/** Start with what Gloren knows about a site, or would, as if the test site were that one. */
async function begin(file: { entries: object }): Promise<void> {
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], entries }));
  gloren = await launch(folder, [], { GLOREN_SITE_DATA: own });
  await ask('changeSettings', { keepVersions: true });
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

const ask = (name: string, ...given: unknown[]) => askIn(gloren.ui, name, ...given);
const askIn = (ui: Page, name: string, ...given: unknown[]) =>
  ui.evaluate(([name, given]) => Reflect.get(window, 'glorenHost')[name](...given), [
    name,
    given,
  ] as const);
const visit = async (path: string): Promise<Page> => {
  await gloren.go(`${site.host}${path}`);
  return gloren.page(`${site.url}${path}`);
};
const kept = (query: Partial<EntryQuery> = {}): Promise<readonly KeptEntry[]> =>
  ask('getEntries', { search: '', kind: null, before: null, ...query });
const accounts = async () =>
  ((await ask('getAccounts')) as readonly Account[]).map(({ site, name }) => `${name} ${site}`);
/** For each text on a page: which post it answers, and whose. */
const answersOn = async (path: string) =>
  Object.fromEntries(
    (await kept({ search: `on:${site.url}${path}` })).map(({ fields }) => [
      fields.text,
      `${fields.parent ?? '-'} ${fields.to ?? '-'}`,
    ]),
  );

// As on x.com, for somebody who is signed in

interface Post {
  readonly id: string;
  readonly by: string;
  readonly text: string;
  /** A line leads to it from the post above. */
  readonly joined?: boolean;
  /** Where the site says "Replying to". */
  readonly to?: string;
  readonly opened?: boolean;
}
const tweet = ({ id, by, text, joined, to, opened }: Post) => `
  <div data-testid="cellInnerDiv"><div><article data-testid="tweet" tabindex="${opened ? -1 : 0}"><div><div>
    <div><div><div>${joined ? '<div class="line"></div>' : ''}</div></div></div>
    <div><div data-testid="User-Name"><a role="link" href="/${by}"><span>${by} Lamps</span></a>
        <a role="link" href="/${by}"><span>@${by}</span></a>
        <a role="link" href="/${by}/status/${id}"><time datetime="2026-12-24T10:00:00.000Z">2h</time></a></div>
      ${to ? `<div>Replying to <a role="link" href="/${to}"><span>@${to}</span></a> and <a role="link" href="/dusk">@dusk</a></div>` : ''}
      <div data-testid="tweetText" lang="en"><span>${text}</span> <a role="link" href="/shop">@shop</a></div>
    </div></div></div></article></div></div>`;
const SIDEBAR = `<header><nav><a href="/home">Home</a></nav>
  <button data-testid="SideNav_AccountSwitcher_Button"><div data-testid="UserAvatar-Container-mara">M</div></button></header>`;
const onX = (posts: string) => html('X', `${SIDEBAR}<main>${posts}</main>`);

const QUESTION = `Is it lit? ${'I can never tell from here. '.repeat(20)}`.trim();
const CONVERSATION = onX(
  [
    tweet({ id: '100', by: 'dusk', text: 'Who keeps the light?' }),
    tweet({ id: '101', by: 'foobar', text: QUESTION, joined: true, opened: true }),
    tweet({ id: '102', by: 'mara', text: 'It is' }),
    tweet({ id: '103', by: 'foobar', text: 'Good', joined: true }),
    tweet({ id: '104', by: 'sailor', text: 'I can see it' }),
    '<div data-testid="cellInnerDiv"><h2>Discover more</h2></div>',
    tweet({ id: '900', by: 'shop', text: 'Buy lamps' }),
  ].join(''),
);

test('knows what the person answered to somebody, and who answered them', async () => {
  await begin(shipped('x.com'));
  site.set('/foobar/status/101', CONVERSATION);
  await visit('/foobar/status/101');
  await expect
    .poll(() => answersOn('/foobar/status/101'))
    .toEqual({
      'Who keeps the light? @shop': '- -',
      [`${QUESTION} @shop`]: '100 dusk',
      'It is @shop': '101 foobar',
      'Good @shop': '102 mara',
      'I can see it @shop': '101 foobar',
      'Buy lamps @shop': '- -',
    });
  await expect.poll(accounts).toEqual(['mara x.com']);

  // On a profile, the site says whom they answer, and shows what is above some of them.
  const own = [
    tweet({ id: '110', by: 'sailor', text: 'Any fog?' }),
    tweet({ id: '111', by: 'mara', text: 'None', joined: true }),
    tweet({ id: '112', by: 'mara', text: 'Thanks', to: 'foobar' }),
    tweet({ id: '113', by: 'mara', text: 'Good night' }),
  ];
  site.set('/mara/with_replies', onX(own.join('')));
  await visit('/mara/with_replies');
  await expect
    .poll(() => answersOn('/mara/with_replies'))
    .toEqual({
      'Any fog? @shop': '- -',
      'None @shop': '110 sailor',
      'Thanks @shop': '- foobar',
      'Good night @shop': '- -',
    });

  await gloren.go('gloren://collection');
  const search = gloren.ui.getByRole('searchbox');
  const rows = gloren.ui.locator('.gl-entry');
  await expect(rows).toHaveCount(10);
  await gloren.ui.getByRole('button', { name: 'What you wrote' }).click();
  await expect(search).toHaveValue('by:me');
  await expect(rows).toHaveCount(4);
  const answer = rows.filter({ hasText: 'It is' });
  await expect(answer).toContainText('To @foobar: “Is it lit? I can never tell');
  // In one line, however long that was.
  const isTooWide = (element: Element) => element.scrollWidth > element.clientWidth;
  expect((await answer.getByText('To @foobar').boundingBox())?.height).toBeLessThan(30);
  expect(await gloren.ui.locator('.gl-sheet').evaluate(isTooWide)).toBe(false);
  await expect(answer).toContainText('You, @mara');
  await answer.getByRole('button', { name: '@foobar' }).click();
  await expect(search).toHaveValue('to:@foobar');
  await expect(rows).toHaveCount(3);
  await search.fill('by:me to:foobar');
  await expect(rows).toHaveCount(2);
  await gloren.ui.getByRole('button', { name: 'Replies to you' }).click();
  await expect(search).toHaveValue('to:me');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('To you: “It is @shop”');

  // The same for AI, after a yes.
  const asked = {
    words: '',
    author: 'me',
    to: { name: 'foobar' },
    kind: null,
    page: null,
    since: null,
    until: null,
    gone: null,
    skip: 0,
  };
  expect(await ask('findEntriesForAi', asked)).toEqual({ kind: 'refused', missing: 'browsed' });
  await gloren.app.evaluate(({ dialog }) => {
    Object.assign(dialog, { showMessageBox: async () => ({ response: 0 }) });
  });
  await ask('allowAi', 'browsed', true);
  await ask('allowAi', 'cloud', true);
  expect(await ask('findEntriesForAi', asked)).toMatchObject({
    kind: 'found',
    total: 2,
    accounts: [{ site: 'x.com', name: 'mara' }],
    entries: [
      { own: true, answers: { author: 'foobar' } },
      { own: true, answers: { author: 'foobar' } },
    ],
  });
  await expect(ask('findEntriesForAi', { ...asked, author: 'mara' })).rejects.toThrow();

  // Who the person is can be forgotten. What they wrote stays, as anybody's.
  await gloren.ui.getByRole('button', { name: 'Forget that you are mara on x.com' }).click();
  await expect(gloren.ui.getByRole('button', { name: 'What you wrote' })).toBeHidden();
  await expect(rows).toHaveCount(0);
  await search.fill('by:mara');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).not.toContainText('You');
  expect(await accounts()).toEqual([]);
});

test('learns nothing about the person in a private window, or on a site that is not kept', async () => {
  await begin(shipped('x.com'));
  site.set('/home', onX(tweet({ id: '1', by: 'mara', text: 'One' })));
  site.set('/bank', onX(tweet({ id: '2', by: 'mara', text: 'Two' })), {
    headers: { 'Cache-Control': 'no-store' },
  });
  const known = new Set(gloren.app.windows());
  await gloren.press('N', ['shift']);
  const isNew = (one: Page) => !known.has(one) && one.url().startsWith('app://gloren/index');
  await expect.poll(() => gloren.app.windows().some(isNew)).toBe(true);
  const hidden = gloren.app.windows().find(isNew) as Page;
  const address = hidden.getByRole('combobox', { name: 'Address and search' });
  await address.fill(`${site.host}/home`);
  await address.press('Enter');
  await gloren.page(`${site.url}/home`);
  await visit('/bank');
  await hidden.waitForTimeout(6_000);
  expect(await accounts()).toEqual([]);
  expect(await kept()).toEqual([]);

  // A private window does not say either who the person is elsewhere.
  await visit('/home');
  await expect.poll(accounts).toEqual(['mara x.com']);
  expect(await askIn(hidden, 'getAccounts')).toEqual([]);
  await askIn(hidden, 'forgetAccount', 'x.com', 'mara');
  expect(await accounts()).toEqual(['mara x.com']);
});

test('remembers what a conversation is about while the person scrolls through it', async () => {
  await begin(shipped('x.com'));
  const posts = Array.from({ length: 9 }, (_, index) =>
    tweet({
      id: `${200 + index}`,
      by: index === 0 ? 'foobar' : `sailor${index}`,
      text: `${index}`,
    }),
  );
  const cells = [
    ...posts
      .slice(0, 7)
      .map((post, index) => (index === 0 ? post.replace('tabindex="0"', 'tabindex="-1"') : post)),
    '<div data-testid="cellInnerDiv"><h2>Discover more</h2></div>',
    ...posts.slice(7),
  ];
  // It holds four at a time. Two of them stay when it goes on.
  const list = `<div id="list"></div><button id="down">Down</button><button id="far">Far</button><script>
    const cells = ${JSON.stringify(cells).replace(/<\//g, '<\\/')};
    let at = 0;
    const show = () => { list.innerHTML = cells.slice(at, at + 4).join(''); };
    down.onclick = () => { at += 2; show(); };
    show();
  </script>`;
  site.set('/foobar/status/200', onX(list));
  const page = await visit('/foobar/status/200');
  await expect.poll(async () => (await kept()).length).toBe(4);
  for (const count of [6, 7, 9]) {
    await page.getByRole('button', { name: 'Down' }).click();
    await expect.poll(async () => (await kept()).length).toBe(count);
  }
  const answers = await answersOn('/foobar/status/200');
  const said = Object.entries(answers).map(([text, answer]) => [text.split(' ')[0], answer]);
  expect(Object.fromEntries(said)).toEqual({
    0: '- -',
    1: '200 foobar',
    2: '200 foobar',
    3: '200 foobar',
    4: '200 foobar',
    5: '200 foobar',
    6: '200 foobar',
    7: '- -',
    8: '- -',
  });
});

test('reads the comments on a link, and who is signed in', async () => {
  await begin(shipped('news.ycombinator.com'));
  const comment = (id: number, indent: number, by: string, text: string, up = '') => `
    <tr class="athing comtr" id="${id}"><td><table><tbody><tr><td class="ind" indent="${indent}"></td><td class="default">
      <div><span class="comhead"><a href="user?id=${by}" class="hnuser">${by}</a>
        <span class="age" title="2026-12-24T10:00:00"><a href="item?id=${id}">2 hours ago</a></span>
        <span class="navs">${up && ` | <a href="${up}">parent</a>`} | <a href="#9">next</a></span></span></div>
      <div class="comment"><div class="commtext c00">${text}</div></div></td></tr></tbody></table></td></tr>`;
  const top = '<a id="me" href="user?id=mara">mara</a> (12) | <a href="logout">logout</a>';
  const about = `<table class="fatitem"><tbody><tr class="athing submission" id="1"><td>
      <span class="titleline"><a href="https://lamps.example/">Lamps</a></span></td></tr><tr><td class="subtext">
      <span class="subline">by <a href="user?id=foobar" class="hnuser">foobar</a></span></td></tr></tbody></table>`;
  const comments = [
    comment(2, 0, 'dusk', 'Bright'),
    comment(3, 1, 'mara', 'Very', '#2'),
    comment(4, 2, 'dusk', 'Quite', '#3'),
    comment(5, 1, 'sailor', 'Too bright', '#2'),
    comment(6, 0, 'mara', 'Where are they from?'),
  ];
  site.set(
    '/item',
    html('Lamps', `${top}${about}<table><tbody>${comments.join('')}</tbody></table>`),
  );
  await visit('/item');
  await expect
    .poll(() => answersOn('/item'))
    .toEqual({
      Bright: '1 foobar',
      Very: '2 dusk',
      Quite: '3 mara',
      'Too bright': '2 dusk',
      'Where are they from?': '1 foobar',
    });
  await expect.poll(accounts).toEqual(['mara news.ycombinator.com']);

  // In a list of comments on many things, each says itself what it answers.
  const latest = [comment(9, 0, 'foobar', 'From the harbor', 'item?id=6')];
  site.set('/newcomments', html('Comments', `<table><tbody>${latest.join('')}</tbody></table>`));
  await visit('/newcomments');
  await expect.poll(() => answersOn('/newcomments')).toEqual({ 'From the harbor': '6 -' });
  expect(await kept({ search: 'to:me' })).toMatchObject([
    { fields: { text: 'From the harbor' }, answers: { author: 'mara', own: true } },
    { fields: { text: 'Quite' } },
  ]);

  // The link that the comments are about is one of its own, and has a title.
  site.set(
    '/newest',
    html(
      'New',
      `<table><tbody><tr class="athing" id="1"><td><span class="titleline">
      <a href="https://lamps.example/">Lamps</a></span></td></tr><tr><td></td></tr></tbody></table>`,
    ),
  );
  await visit('/newest');
  await expect
    .poll(async () => (await kept({ search: 'by:me from' }))[0]?.answers)
    .toEqual({ author: 'foobar', own: false, words: 'Lamps' });
});

test('says nothing where it cannot be sure', async () => {
  const find = (pages: string, answers: object) => ({
    kind: 'post',
    pages: [pages],
    list: 'part',
    item: '.post',
    id: { attribute: 'id' },
    fields: { author: '.by', text: 'p' },
    answers,
  });
  await begin({
    format: 1,
    site: 'talk.example',
    entries: {
      finds: [
        find('/deep', { depth: { attribute: 'data-depth' } }),
        find('/lines', { to: { at: 'a', starts: '@' }, joined: 'hr' }),
        find('/talk', { page: { id: { at: '.first', attribute: 'id' }, end: 'h2' } }),
      ],
    },
  } as { entries: object });
  const post = (id: string, by: string, more = '', depth = '') =>
    `<div class="post" id="${id}" data-depth="${depth}"><b class="by">${by}</b><p>${id}</p>${more}</div>`;
  const check = async (path: string, posts: string[], answers: Record<string, string>) => {
    site.set(path, html(path, `<main>${posts.join('')}</main>`));
    await visit(path);
    await expect.poll(() => answersOn(path)).toEqual(answers);
  };

  await check(
    '/deep',
    [
      // What it answers is on the page before.
      post('a', 'mara', '', '2'),
      post('b', 'mara', '', '0'),
      post('c', 'dusk', '', '1'),
      post('d', 'mara', '', '3'),
      post('e', 'dusk', '', '1'),
      post('f', 'mara'),
    ],
    { a: '- -', b: '- -', c: 'b mara', d: 'c dusk', e: 'b mara', f: '- -' },
  );

  await check(
    '/lines',
    [
      post('n', 'mara'),
      `<div>${post('o', 'dusk', '<hr>')}</div>`,
      '<button>Show 3 more</button>',
      post('p', 'mara', '<hr>'),
      // The line is from mara, and the post says that it is for somebody else.
      post('q', 'dusk', '<hr><a href="/sailor">sailor</a><a href="/foobar">@foobar</a>'),
      post('r', 'mara', '<hr><a href="/dusk">@Dusk</a>'),
      post('s', 'mara', post('t', 'sailor')),
    ],
    {
      n: '- -',
      o: 'n mara',
      p: '- -',
      q: '- foobar',
      r: 'q Dusk',
      s: '- -',
      t: 's mara',
    },
  );

  await check(
    '/talk',
    [
      post('w', 'dusk'),
      post('x', 'mara').replace('"post"', '"post first"'),
      post('y', 'dusk'),
      '<h2>Others</h2>',
      post('z', 'mara'),
    ],
    { w: '- -', x: '- -', y: 'x mara', z: '- -' },
  );
});

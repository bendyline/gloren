import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdviceState, KeptEntry } from '@bendyline/gloren';
import { type Page, expect as soon, test } from '@playwright/test';
import { type Gloren, launch, newFolder, removeFolder } from './launch.ts';
import { type Site, page as html, startSite } from './site.ts';

// Recommendations on pages made like those of reddit.com and linkedin.com, with the data that Gloren
// ships for them. Both sites show more to people who are signed in, and strangers see neither. So
// these pages follow what others wrote about them, and everybody on them is made up.

test.describe.configure({ mode: 'parallel' });
const expect = soon.configure({ timeout: 20_000 });

let site: Site;
let folder: string;
let gloren: Gloren;

const SITES = join(import.meta.dirname, '../../site-data/src/sites');
const AI = join(import.meta.dirname, 'stand-in-ai.mjs');

/** Start as if the test site were one that Gloren knows. */
async function start(name: 'reddit.com' | 'linkedin.com'): Promise<void> {
  const file = JSON.parse(readFileSync(join(SITES, `${name}.json`), 'utf8'));
  const own = join(folder, 'site.json');
  const entries = { ...file.entries, examples: [] };
  await writeFile(own, JSON.stringify({ ...file, hosts: [site.host], entries }));
  gloren = await launch(folder, [], { GLOREN_SITE_DATA: own, GLOREN_AI: AI });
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
  const page = await gloren.page(`${site.url}${path}`);
  const load = async () => {
    const { tabs, activeId } = await gloren.state();
    return tabs.find(({ id }) => id === activeId)?.load;
  };
  await expect.poll(load).toBe('idle');
  return page;
};
const call = <T>(method: string, ...args: unknown[]): Promise<T> =>
  gloren.ui.evaluate(([method, args]) => Reflect.get(window, 'glorenHost')[method](...args), [
    method,
    args,
  ] as const);
const recommend = () => gloren.ui.getByRole('button', { name: /^Recommend what to do/ }).click();
const cardsOf = async () => (await call<AdviceState>('getAdvice')).cards;
/** What is recommended, by the id of the post. */
const acts = async () =>
  Object.fromEntries(
    (await cardsOf()).map(({ id, acts }) => [
      id,
      acts.map(({ act, done }) => `${act}${done ? ' done' : ''}`).join(', '),
    ]),
  );

/** For each of the first posts that it gets, the model recommends all there is to do. */
const answerAll = (count: number, draft = '') =>
  gloren.app.evaluate(
    (_electron, answers) => Object.assign(Reflect.get(globalThis, 'aiAnswers'), answers),
    {
      advice: {
        posts: Array.from({ length: count }, (_, index) => ({
          ...{ post: index + 1, about: 'Lamps', personal: false, note: 0, fits: 'closely' },
          ...{ do: ['like', 'repost', 'reply'], why: `Reason ${index + 1}.` },
        })),
        idea: '',
      },
      draft: { draft },
    },
  );
/** What the model was told last, without line ends. */
const toldLast = (): Promise<string> =>
  gloren.app.evaluate(() => {
    const requests = Reflect.get(globalThis, 'aiRequests') as {
      messages: { content: string }[];
    }[];
    const messages = requests.at(-1)?.messages ?? [];
    return messages.map(({ content }) => content).join('\n');
  });

/** Where the cards on the page are, by what they say. */
const cards = () =>
  gloren.app.evaluate(async ({ BaseWindow, WebContentsView }) => {
    const found: Record<string, number> = {};
    for (const view of BaseWindow.getAllWindows().flatMap(
      ({ contentView }) => contentView.children,
    )) {
      if (!(view instanceof WebContentsView) || !view.getVisible()) continue;
      if (view.webContents.getURL() !== 'app://gloren/card.html') continue;
      const text = await view.webContents.executeJavaScript('document.body.innerText');
      found[String(text).replace(/\s+/g, ' ').trim()] = view.getBounds().y;
    }
    return found;
  });
const cardTexts = async () => Object.keys(await cards()).sort();
const cardPage = (text: string) =>
  expect.poll(async () => {
    for (const page of gloren.app.windows()) {
      if (!page.url().endsWith('/card.html')) continue;
      if ((await page.locator('body').innerText()).includes(text)) return page;
    }
    return null;
  });

// As on reddit.com

const REDDIT = `<style>body { margin: 0 } main { width: 420px } shreddit-post, shreddit-comment { display: block }
    shreddit-post { min-height: 200px; border: 1px solid #ccc } shreddit-comment { padding-left: 12px }
    [slot="comment"] { height: 120px }</style>
  <script>
    const vote = '<button upvote aria-pressed="false">Upvote</button><button downvote aria-pressed="false">Downvote</button>';
    const define = (name, inside, ready) => customElements.define(name, class extends HTMLElement {
      connectedCallback() {
        this.attachShadow({ mode: 'open' }).innerHTML = inside;
        ready?.(this, this.shadowRoot.querySelector('button'));
      }
    });
    addEventListener('DOMContentLoaded', () => {
      define('shreddit-post', '<slot name="credit-bar"></slot><slot name="title"></slot><slot name="text-body"></slot>' + vote,
        (post, button) => {
          const set = (is) => button.setAttribute('aria-pressed', String(is));
          set(post.hasAttribute('voted'));
          button.onclick = () => set(button.getAttribute('aria-pressed') !== 'true');
        });
      define('shreddit-comment', '<slot name="comment"></slot><slot name="actionRow"></slot><slot name="children"></slot>');
      define('shreddit-comment-action-row', vote, (row, button) => {
        button.onclick = () => row.setAttribute('vote-state', row.getAttribute('vote-state') === 'UP' ? 'NONE' : 'UP');
      });
    });
  </script>`;
interface RedditPost {
  readonly by?: string;
  readonly text?: string;
  readonly more?: string;
  readonly context?: 'AggregateFeed' | 'CommentsPage';
}
const redditPost = (
  id: string,
  title: string,
  { by = 'foobar', text = '', more = '', context = 'AggregateFeed' }: RedditPost = {},
) => `<article><shreddit-post id="t3_${id}" post-title="${title}" author="${by}" view-context="${context}"
    permalink="/r/lamps/comments/${id}/a_title/" subreddit-prefixed-name="r/lamps" score="42" comment-count="7"
    created-timestamp="2026-12-24T10:00:00.310000+0000" ${more}>
    <span slot="credit-bar"><a href="/r/lamps/">r/lamps</a> 2 hr. ago</span>
    <a slot="title" href="/r/lamps/comments/${id}/a_title/">${title}</a>
    ${text && `<div slot="text-body"><p>${text}</p></div>`}</shreddit-post></article>`;
const comment = (id: string, by: string, said: string, depth: number, inside = '') => `
  <shreddit-comment thingid="t1_${id}" author="${by}" depth="${depth}" score="3" created="2026-12-24T11:00:00.000000+0000"
    permalink="/r/lamps/comments/a1/comment/${id}/" ${depth > 0 ? 'slot="children"' : ''}>
    <div slot="comment"><p>${said}</p></div>
    <shreddit-comment-action-row slot="actionRow" vote-state="NONE"></shreddit-comment-action-row>${inside}</shreddit-comment>`;
const onReddit = (content: string) =>
  html(
    'reddit',
    `<shreddit-app user-logged-in="true"><after-login-toast-dispatcher username="keeper"></after-login-toast-dispatcher>
     <main>${content}</main></shreddit-app>`,
    REDDIT,
  );

test('recommends an upvote or a reply for the posts of a list on Reddit', async () => {
  await start('reddit.com');
  site.set(
    '/',
    onReddit(
      [
        redditPost('a1', 'Who cleans a Fresnel lens?', { text: 'Mine has salt on it.' }),
        '<shreddit-ad-post><div slot="title">Buy my soup</div></shreddit-ad-post>',
        redditPost('a2', 'Buy my lamps', { more: 'promoted' }),
        redditPost('a3', 'My own lamp', { by: 'keeper' }),
        redditPost('a4', 'A lamp at dusk', { by: 'mara', more: 'voted' }),
        redditPost('a5', 'Low tide today'),
      ].join(''),
      // Low enough that the first four are in view, also on a small screen.
    ).replace('min-height: 200px', 'min-height: 130px'),
  );
  const page = await visit('/');
  await answerAll(2, 'I use vinegar.');
  await recommend();
  // Nobody can repost, and the last one has an upvote already.
  await expect.poll(acts).toEqual({ t3_a1: 'like, reply', t3_a4: 'reply' });
  const [first] = await cardsOf();
  expect(first).toMatchObject({
    ...{ author: '@foobar', url: 'https://www.reddit.com/r/lamps/comments/a1/a_title/' },
    ...{ sends: 'copy', longest: null },
  });
  const told = await toldLast();
  expect(told).toContain('The person is @keeper there.');
  expect(told).toContain('What is special about reddit.com: A like is an upvote here.');
  expect(told).toContain(
    '@foobar in r/lamps: Who cleans a Fresnel lens? | Mine has salt on it. | 7 replies, 42 likes',
  );
  expect(told).toContain('@mara in r/lamps: A lamp at dusk | 7 replies');
  expect(told).not.toMatch(/Buy my|My own lamp|- repost:/);

  await expect
    .poll(cardTexts)
    .toEqual(['Reply Reason 2. Draft a reply', 'Upvote Reply Reason 1. Draft a reply']);
  // The button is in the shadow root of the post.
  await page.locator('#t3_a1 button[upvote]').click();
  await expect.poll(cardTexts).toContain('Upvoted Reply Reason 1. Draft a reply');
  await call('pressAdvice', 't3_a1', { do: 'draft' });
  await cardPage('Another draft').not.toBeNull();
  const said = (await cardTexts()).join();
  expect(said).toContain('Copy');
  expect(said).not.toContain('Open on');
  expect(await toldLast()).toContain('What is special about reddit.com');
});

test('knows a conversation on Reddit, and keeps what gets an upvote', async () => {
  await start('reddit.com');
  site.set(
    '/r/lamps/comments/a1/a_title/',
    onReddit(
      `${redditPost('a1', 'Who cleans a Fresnel lens?', { text: 'Mine has salt on it.', context: 'CommentsPage' })}
       <shreddit-comment-tree>
         ${comment('c1', 'mara', 'With vinegar', 0, comment('c2', 'dusk', 'Never on old brass', 1, comment('c3', 'mara', 'Why not?', 2)))}
         ${comment('c4', 'keeper', 'I ask the harbor', 0)}
       </shreddit-comment-tree>
       ${comment('c9', 'sailor', 'Best of last week', 0)}
       ${redditPost('b1', 'Another post')}`,
    ),
  );
  const page = await visit('/r/lamps/comments/a1/a_title/');
  await answerAll(4);
  await recommend();
  const all = {
    t3_a1: 'like, reply',
    t1_c1: 'like, reply',
    t1_c2: 'like, reply',
    t1_c3: 'like, reply',
  };
  // At most half of the posts get a recommendation.
  await expect.poll(async () => Object.keys(await acts()).length).toBe(2);
  expect(all).toMatchObject(await acts());
  const told = await toldLast();
  expect(told).toMatch(
    /@mara to @foobar: With vinegar \|[^\n]*in reply to "Who cleans a Fresnel lens\? Mine has salt on it\."/,
  );
  expect(told).toMatch(/@dusk to @mara: Never on old brass \|[^\n]*in reply to "With vinegar"/);
  expect(told).toMatch(/@mara to @dusk: Why not\? \|[^\n]*in reply to "Never on old brass"/);
  expect(told).not.toMatch(/harbor|last week|Another post/);

  // An answer inside of a comment has a place of its own, and so has the comment.
  const places = async () => Object.values(await cards()).sort((a, b) => a - b);
  await expect.poll(async () => (await places()).length).toBe(2);
  const [post = 0, first = 0] = await places();
  const topOf = (id: string) => page.locator(id).evaluate((one) => one.getBoundingClientRect().y);
  const apart = (await topOf('[thingid="t1_c1"]')) - (await topOf('#t3_a1'));
  expect(Math.abs(first - post - apart)).toBeLessThan(12);

  await page.locator('[thingid="t1_c1"] > shreddit-comment-action-row button[upvote]').click();
  await expect.poll(async () => (await acts()).t1_c1).toBe('like done, reply');
  await gloren.ui.getByRole('button', { name: 'Keep them' }).click();
  const titles = async () => {
    const all = { search: '', kind: 'post', tag: null, site: null, person: null, folder: null };
    const { notes } = await call<{ notes: { title: string }[] }>('findNotes', { ...all, skip: 0 });
    return notes.map(({ title }) => title);
  };
  await expect.poll(titles).toEqual(['With vinegar']);
  await page.locator('#t3_a1 button[upvote]').click();
  await expect
    .poll(async () => (await titles()).sort())
    .toEqual(['Who cleans a Fresnel lens?', 'With vinegar']);
});

// As on linkedin.com

/** The number of a post as LinkedIn packs it: a message with it, in the field for its kind. */
function packed(field: 1 | 2, id: bigint): string {
  const number: number[] = [];
  for (let left = id << 1n; left > 0n; left >>= 7n) {
    number.push(Number(left & 127n) + (left > 127n ? 128 : 0));
  }
  const bytes = [8 * field + 2, number.length + 1, 8, ...number];
  return Buffer.from(bytes).toString('base64url');
}
interface LinkedInPost {
  /** Their page, such as `in/mara-lamps-1`. */
  readonly page: string;
  readonly name: string;
  readonly said: string;
  readonly field?: 1 | 2;
  readonly state?: string;
  /** Above the post, such as who likes it. */
  readonly above?: string;
  readonly below?: string;
}
const link = (page: string, name: string) =>
  `<a href="https://www.linkedin.com/${page}/"><img src="/icon.png" alt=""></a>
   <a href="https://www.linkedin.com/${page}/"><p>${name} • 2nd</p><p>Keeper of lamps</p></a>`;
const reaction = (state: string, count: number | string) =>
  `<button aria-label="Reaction button state: ${state}" onclick="react(this)">${count}</button>`;
const linkedInPost = (
  id: bigint,
  { page, name, said, field = 1, state = 'no reaction', above = '', below = '' }: LinkedInPost,
) => {
  const key = `Hash${id}FeedType_MAIN_FEED_RELEVANCE`;
  const tools = `${packed(field, id)}-replaceableCommentTools${key}`;
  return `<div data-lazy-mount-id="${id}"><div id="expanded${key}" componentkey="expanded${key}">
    <div role="listitem" componentkey="update-card-focus${key}">${above}
      ${link(page, name)}<button aria-label="Open control menu for post by ${name}">…</button>
      <p><span data-testid="expandable-text-box">${said}
        <button data-testid="expandable-text-button">… more</button></span></p>
      ${reaction(state, 12)}<button aria-label="Comment">3</button><button aria-label="Repost">&#8203;</button>
      ${below}<div id="${tools}" componentkey="${tools}"></div></div></div></div>`;
};
const linkedInComment = `<div id="replaceableComment_urn:li:comment:(urn:li:activity:7391000000000000044,1)">
  ${link('in/sailor-3', 'Sailor')}<span data-testid="expandable-text-box">What a comment says</span>${reaction('Like', 5)}</div>`;
const onLinkedIn = (content: string) =>
  html(
    'Feed | LinkedIn',
    `<aside data-view-name="identity-module"><a href="https://www.linkedin.com/in/keeper-1/">Keeper</a></aside>
     <main><div data-testid="mainFeed">${content}</div></main><script>
       const react = (button) => {
         const isOn = !button.ariaLabel.endsWith('no reaction');
         button.ariaLabel = 'Reaction button state: ' + (isOn ? 'no reaction' : 'Like');
       };
     </script>`,
    `<style>body { margin: 0; height: 100vh; overflow: hidden } main { height: 100vh; overflow: auto }
       aside { position: absolute; right: 0; bottom: 0 } [data-testid="mainFeed"] { width: 420px; height: 3000px }
       [data-lazy-mount-id] { min-height: 230px; border: 1px solid #ccc }</style>`,
  );
const URN = 'urn:li:activity:73910000000000000';

test('recommends on LinkedIn, where a post says little about itself', async () => {
  await start('linkedin.com');
  site.set(
    '/feed/',
    onLinkedIn(
      [
        linkedInPost(7391000000000000044n, {
          ...{ page: 'in/mara-lamps-1', name: 'Mara Lamps', said: 'Who cleans a Fresnel lens?' },
          // Not who wrote it, and not what it says.
          above: `<div componentkey="feed-header">${link('in/dusk-2', 'Dusk')} likes this</div>`,
          below: linkedInComment,
        }),
        linkedInPost(7391000000000000022n, {
          ...{ page: 'company/lamps', name: 'Lamps Inc.', said: 'We make lamps', field: 2 },
          state: 'Like',
        }),
        linkedInPost(7391000000000000055n, {
          ...{ page: 'in/keeper-1', name: 'Keeper', said: 'My own words' },
        }),
        linkedInPost(7391000000000000066n, {
          ...{ page: 'in/dusk-2', name: 'Dusk', said: 'Low tide today' },
        }),
      ].join(''),
    ),
  );
  const page = await visit('/feed/');
  await answerAll(2, 'I use vinegar.');
  await recommend();
  const company = 'urn:li:ugcPost:7391000000000000022';
  await expect.poll(acts).toEqual({ [`${URN}44`]: 'like, reply', [company]: 'reply' });
  expect(await cardsOf()).toMatchObject([
    { author: 'Mara Lamps', url: `https://www.linkedin.com/feed/update/${URN}44`, sends: 'copy' },
    { author: 'Lamps Inc.', url: `https://www.linkedin.com/feed/update/${company}` },
  ]);
  const told = await toldLast();
  expect(told).toContain('The person is @keeper-1 there.');
  expect(told).toContain('What is special about linkedin.com: People are here');
  expect(told).toMatch(
    /- 2025-11-0\d \d\d:\d\d \| @mara-lamps-1 \(Mara Lamps\): Who cleans a Fresnel lens\? \| 12 likes, 3 replies\n/,
  );
  expect(told).toContain('@dusk-2 (Dusk): Low tide today');
  expect(told).toMatch(/\| Lamps Inc\.: We make lamps \| 12 likes/);
  expect(told).not.toMatch(/more \||What a comment says|My own words|- repost:/);

  // It is a part of the page that scrolls, and not the page.
  const card = 'Reply Reason 2. Draft a reply';
  await expect.poll(cardTexts).toEqual(['Like Reply Reason 1. Draft a reply', card]);
  const before = (await cards())[card] ?? 0;
  await page.locator('main').evaluate((main) => main.scrollTo(0, 60));
  await expect.poll(async () => (await cards())[card]).toBe(before - 60);
  await page.getByRole('button', { name: 'Reaction button state: no reaction' }).first().click();
  await expect.poll(cardTexts).toContain('Liked Reply Reason 1. Draft a reply');
});

test('reads what LinkedIn still shows in its older way', async () => {
  await start('linkedin.com');
  await call('changeSettings', { keepVersions: true });
  const older = (id: string, name: string, page: string, pressed: boolean) => `
    <div data-id="${URN}${id}"><div class="feed-shared-update-v2" data-urn="${URN}${id}">
      <a class="update-components-actor__meta-link" href="https://www.linkedin.com/${page}?miniProfile=1">
        <span class="update-components-actor__title"><span><span aria-hidden="true">${name}</span>
          <span style="position: absolute; width: 1px; height: 1px; overflow: hidden">${name}</span></span></span></a>
      <div class="update-components-text"><span>Post ${id}</span></div>
      <button class="react-button__trigger" aria-pressed="${pressed}">Like</button>
      <article class="comments-comment-entity"><a href="https://www.linkedin.com/in/sailor-3">Sailor</a>
        <div class="update-components-text">What a comment says</div></article></div></div>`;
  site.set(
    '/company/lamps/posts/',
    onLinkedIn(
      older('61', 'Mara Lamps', 'in/mara-lamps-1', false) +
        older('62', 'Lamps Inc.', 'company/lamps/posts', true) +
        older('63', 'Dusk', 'in/dusk-2', false),
    ),
  );
  await visit('/company/lamps/posts/');
  await answerAll(2);
  await recommend();
  await expect.poll(acts).toEqual({ [`${URN}61`]: 'like, reply', [`${URN}62`]: 'reply' });
  const kept = () =>
    call<readonly KeptEntry[]>('getEntries', { search: '', kind: 'post', before: null });
  await expect.poll(async () => (await kept()).length).toBe(3);
  const fields = (await kept()).map(({ fields: { author, name, text } }) => [author, name, text]);
  expect(fields.sort()).toEqual(
    [
      ['mara-lamps-1', 'Mara Lamps', 'Post 61'],
      [undefined, 'Lamps Inc.', 'Post 62'],
      ['dusk-2', 'Dusk', 'Post 63'],
    ].sort(),
  );
});

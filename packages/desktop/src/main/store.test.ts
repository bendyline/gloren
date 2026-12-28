import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pageNoteId } from './note-names.ts';
import { PICTURE_ICON, ProfileStore, type SavedTab, atStart, parseSavedWindows } from './store.ts';

let store: ProfileStore;
beforeEach(() => {
  store = new ProfileStore(':memory:');
});
afterEach(() => store.close());

const DAY = 86_400_000;
const urls = (entries: readonly { url: string }[]) => entries.map(({ url }) => url);

describe('history', () => {
  it('counts visits, keeps the title, and lists the latest first', () => {
    store.recordVisit('https://a.example/', 'A', true, 1000);
    store.recordVisit('https://b.example/', 'B', false, 2000);
    store.recordVisit('https://a.example/', '', false, 3000);
    expect(store.getHistory('', null)).toMatchObject([
      { url: 'https://a.example/', title: 'A', visits: 2, visitedAt: 3000 },
      { url: 'https://b.example/', visits: 1 },
    ]);
    expect(urls(store.getHistory('', 3000))).toEqual(['https://b.example/']);
    expect(store.getVisits('https://a.example/')).toEqual({ count: 2, firstAt: 1000 });
    expect(store.getVisits('https://never.example/')).toBeNull();
  });

  it('searches titles and addresses for every word, and takes wildcards literally', () => {
    store.recordVisit('https://garden.example/roses', 'Spring in the garden', false);
    store.recordVisit('https://shop.example/100%25', '100% wool', false);
    expect(urls(store.getHistory('GARDEN spring', null))).toEqual(['https://garden.example/roses']);
    expect(store.getHistory('garden wool', null)).toEqual([]);
    expect(urls(store.getHistory('0% w', null))).toEqual(['https://shop.example/100%25']);
    expect(store.getHistory('_', null)).toEqual([]);
  });

  it('forgets a page with its visits and its icon', () => {
    store.recordVisit('https://a.example/', 'A', false);
    store.setIcon('https://a.example/', 'https://a.example/i.png', 'data:image/png;base64,AA==');
    expect(store.getHistory('', null)[0]?.icon).toBe('data:image/png;base64,AA==');
    store.removeHistory('https://a.example/');
    expect(store.getHistory('', null)).toEqual([]);
    store.recordVisit('https://a.example/', 'A', false);
    expect(store.getHistory('', null)[0]).toMatchObject({ icon: null, visits: 1 });
  });

  it('knows the icon of a page, or else the last one of its site', () => {
    const icon = (name: string) => `data:image/png;base64,${name}`;
    for (const [at, path] of ['old', 'new', 'none'].entries()) {
      store.recordVisit(`https://a.example/${path}`, path, false, at);
    }
    store.recordVisit('https://a.example.org/', 'Another site', false, 9);
    store.setIcon('https://a.example/old', 'https://a.example/old.png', icon('AA'));
    store.setIcon('https://a.example/new', 'https://a.example/new.png', icon('BB'));
    store.setIcon('https://a.example.org/', 'https://a.example.org/i.png', icon('CC'));
    expect(store.getIcon('https://a.example/old')?.data).toBe(icon('AA'));
    expect(store.getIcon('https://a.example/none')?.data).toBe(icon('BB'));
    expect(store.getIcon('https://a.example:8080/')).toBeNull();
    expect(store.getIcon('gloren://history')).toBeNull();
    // A picture that stands in for an icon does not take the place of one.
    const picture = { url: `${PICTURE_ICON}https://a.example/wide.png`, data: icon('DD') };
    store.setIcon('https://a.example/none', picture.url, picture.data);
    expect(store.getIcon('https://a.example/none')?.data).toBe(icon('BB'));
    store.recordVisit('https://b.example/', 'No icon', false);
    store.setIcon('https://b.example/', picture.url, picture.data);
    expect(store.getIcon('https://b.example/other')).toEqual(picture);
  });

  it('keeps an icon that is written into its page, once for all of its pages', () => {
    const drawn = `data:image/svg+xml,${'x'.repeat(5000)}`;
    for (const url of ['https://a.example/1', 'https://a.example/2']) {
      store.recordVisit(url, '', false);
      store.setIcon(url, drawn, drawn);
    }
    expect(store.getHistory('', null).map(({ icon }) => icon)).toEqual([drawn, drawn]);
    const kept = store.getIcon('https://a.example/1');
    expect(kept?.data).toBe(drawn);
    expect(kept?.url.length).toBeLessThan(100);
    expect(store.getIcon('https://a.example/2')).toEqual(kept);
  });

  it('names each site once among the frequent ones', () => {
    for (const path of ['one', 'two', 'two']) {
      store.recordVisit(`https://a.example/${path}`, path, false);
    }
    store.recordVisit('https://b.example/', 'B', false);
    expect(urls(store.getFrequent())).toEqual(['https://a.example/two', 'https://b.example/']);
  });
});

describe('suggestions', () => {
  it('puts the start of a host before the same word elsewhere', () => {
    const now = Date.now();
    for (let count = 0; count < 5; count += 1) {
      store.recordVisit('https://blog.example/wiki-tips', 'Tips', false, now);
    }
    store.recordVisit('https://en.wikipedia.org/', 'Wikipedia', false, now - 5 * DAY);
    store.recordVisit('https://wiki.example/', 'Wiki', false, now - 5 * DAY);
    expect(urls(store.suggest('wiki'))).toEqual([
      'https://wiki.example/',
      'https://en.wikipedia.org/',
      'https://blog.example/wiki-tips',
    ]);
  });

  it('shows a page once, as a bookmark when it is one', () => {
    store.recordVisit('https://a.example/', 'Apples', false);
    store.addBookmark('https://a.example/', 'Apples');
    expect(store.suggest('apples')).toMatchObject([{ kind: 'bookmark', title: 'Apples' }]);
    expect(store.suggest('  ')).toEqual([]);
  });
});

it('keeps bookmarks when history is cleared', () => {
  store.recordVisit('https://a.example/', 'A', false);
  store.setIcon('https://a.example/', 'https://a.example/i.png', 'data:image/png;base64,AA==');
  store.addBookmark('https://a.example/', 'A');
  store.clear('history');
  expect(store.getHistory('', null)).toEqual([]);
  expect(store.getBookmarks()).toMatchObject([
    { url: 'https://a.example/', icon: 'data:image/png;base64,AA==' },
  ]);
});

describe('bookmarks', () => {
  const guide = 'https://lamps.example/guide';
  const inNotebook = { url: guide, title: 'Lamps', id: 'lamps.example/page/x', at: 5 };

  it('are the pages in the notebook', () => {
    expect(store.mirrorBookmarks([inNotebook], true)).toBe(true);
    expect(store.mirrorBookmarks([inNotebook], true)).toBe(false);
    expect(store.getBookmarks()).toMatchObject([
      { url: guide, title: 'Lamps', note: 'lamps.example/page/x', createdAt: 5 },
    ]);
    expect(store.getLooseBookmarks()).toEqual([]);
    expect(store.mirrorBookmarks([{ ...inNotebook, title: 'Lamp guide' }], true)).toBe(true);
    expect(store.getBookmarks()).toMatchObject([{ title: 'Lamp guide' }]);
    // Not while a part of the notebook could not be read.
    expect(store.mirrorBookmarks([], false)).toBe(false);
    expect(store.mirrorBookmarks([], true)).toBe(true);
    expect(store.getBookmarks()).toEqual([]);
  });

  it('stay without a note, until they have one', () => {
    store.addBookmark(guide, 'Lamps');
    expect(store.mirrorBookmarks([], true)).toBe(false);
    expect(store.getLooseBookmarks()).toMatchObject([{ url: guide }]);
    store.mirrorBookmarks([inNotebook], true);
    expect(store.getLooseBookmarks()).toEqual([]);
  });

  it('are known by every way to their page', () => {
    store.mirrorBookmarks([{ ...inNotebook, id: pageNoteId(guide) ?? '' }], true);
    expect(store.isBookmarked(`${guide}?utm_source=x#top`)).toBe(true);
    expect(store.isBookmarked('https://lamps.example/other')).toBe(false);
    store.removeBookmark(`${guide}#top`);
    expect(store.isBookmarked(guide)).toBe(false);
  });
});

it('remembers decisions by origin, and drops settings it cannot read', () => {
  store.setDecision('https://a.example', 'camera', 'allow');
  store.setDecision('https://a.example', 'camera', 'block');
  expect(store.getDecision('https://a.example', 'camera')).toBe('block');
  expect(store.getDecision('https://b.example', 'camera')).toBeNull();
  store.forgetDecision('https://a.example', 'camera');
  expect(store.getDecisions()).toEqual([]);

  store.changeSettings({ searchEngine: 'brave' });
  expect(store.getSettings()).toMatchObject({ searchEngine: 'brave', restoreTabs: true });
  // Written by a version that knew fewer settings.
  store.setFact('settings', { searchEngine: 'bing', restoreTabs: false });
  expect(store.getSettings()).toMatchObject({ searchEngine: 'bing', paneWidth: 232 });
  store.setFact('settings', { searchEngine: 'none' });
  expect(store.getSettings().searchEngine).toBe('duckduckgo');
});

it('remembers what holds for all pages of a site, until the person takes it back', () => {
  const [a, b] = ['https://a.example', 'https://b.example'];
  store.setKeepRule(a, 'always');
  store.setSignedInChecks(a, true);
  store.setSignedInChecks(a, true);
  store.setKeepRule(b, 'never');
  expect(store.getLikesRule(a)).toBeNull();
  store.setLikesRule(a, 'no-likes');
  store.setLikesRule(b, 'likes');
  expect(store.getLikesRule(b)).toBe('likes');
  expect([a, b, 'https://www.a.example'].map((one) => store.checksSignedIn(one))).toEqual([
    ...[true, false, false],
  ]);
  expect(store.getSiteRules()).toEqual([
    { origin: a, rule: 'always' },
    { origin: a, rule: 'no-likes' },
    { origin: a, rule: 'signed-in' },
    { origin: b, rule: 'likes' },
    { origin: b, rule: 'never' },
  ]);
  store.setLikesRule(b, null);
  expect(store.getLikesRule(b)).toBeNull();
  store.setSignedInChecks(a, false);
  expect(store.checksSignedIn(a)).toBe(false);
  expect(store.getKeepRule(a)).toBe('always');
  store.setSignedInChecks(a, true);
  store.clear('permissions');
  expect(store.getSiteRules()).toEqual([]);
});

describe('what AI set aside', () => {
  const post = (at: number, more = {}) => ({
    site: 'x.example',
    kind: 'post' as const,
    fields: { author: 'foobar', text: `Post of ${at}` },
    page: 'https://x.example/home',
    reason: 'Useful later',
    at,
    ...more,
  });

  it('is there once, the latest first, until the person removes it', () => {
    store.setAside('1', post(1_000));
    store.setAside('2', post(2_000));
    store.setAside('1', post(3_000));
    expect(store.getSetAside().map(({ entry, at }) => [entry, at])).toEqual([
      ['1', 3_000],
      ['2', 2_000],
    ]);
    const [latest] = store.getSetAside();
    expect(latest).toMatchObject(post(3_000));
    expect(store.getSetAside(latest?.id)).toEqual([latest]);
    store.removeSetAside(latest?.id ?? 0);
    expect(store.getSetAside().map(({ entry }) => entry)).toEqual(['2']);
  });

  it('is never more than 500', () => {
    for (let at = 1; at <= 503; at += 1) store.setAside(String(at), post(at));
    expect(store.getSetAside()).toHaveLength(500);
    expect(store.getSetAside().at(-1)?.entry).toBe('4');
  });

  it('goes with the history, and with the page it was on', () => {
    store.setAside('1', post(1_000));
    store.setAside('2', post(1_000, { page: 'https://x.example/foobar' }));
    store.removeHistory('https://x.example/home');
    expect(store.getSetAside().map(({ entry }) => entry)).toEqual(['2']);
    store.clear('history');
    expect(store.getSetAside()).toEqual([]);
  });
});

it('recommends by itself, and to models elsewhere, only where the person said so', () => {
  const X = 'https://x.example';
  expect(store.hasAdviceRule(X, 'advice')).toBe(false);
  store.setAdviceRule(X, 'advice', true);
  store.setAdviceRule(X, 'advice', true);
  expect(store.hasAdviceRule(X, 'advice')).toBe(true);
  expect(store.hasAdviceRule(X, 'advice-cloud')).toBe(false);
  expect(store.getSiteRules()).toEqual([{ origin: X, rule: 'advice' }]);
  store.setAdviceRule(X, 'advice-cloud', true);
  store.setAdviceRule(X, 'advice', false);
  expect(store.getSiteRules()).toEqual([{ origin: X, rule: 'advice-cloud' }]);
  store.clear('permissions');
  expect(store.getSiteRules()).toEqual([]);
});

describe('atStart', () => {
  const at = (path: string) => ({ url: `https://a.example/${path}`, title: path });
  const tab = (index: number, ...paths: string[]): SavedTab => ({
    internal: null,
    pin: at('home'),
    entries: paths.map(at),
    index,
  });

  it('goes back to the page that is pinned, and keeps where the person was', () => {
    const wandered = tab(3, 'before', 'home', 'home#top', 'post', 'reply');
    expect(atStart(wandered)).toEqual({ ...wandered, index: 2 });
    expect(atStart(tab(0, 'before', 'home'))).toMatchObject({ index: 1 });
    // It fell out of the history.
    const far = atStart(tab(1, 'post', 'reply'));
    expect(far).toEqual(tab(0, 'home', 'post', 'reply'));
    expect(atStart(far)).toEqual(far);
    expect(atStart({ ...tab(1, 'home', 'post'), internal: 'history' })).toEqual(
      tab(0, 'home', 'post'),
    );
  });

  it('leaves all others as they were', () => {
    const others: SavedTab[] = [
      { ...tab(1, 'home', 'post'), pin: null },
      { internal: 'settings', pin: { url: 'gloren://settings', title: '' }, entries: [], index: 0 },
    ];
    expect(others.map(atStart)).toEqual(others);
  });
});

describe('parseSavedWindows', () => {
  it('keeps web pages and built-in pages only', () => {
    const entries = [
      { url: 'https://a.example/', title: 'A' },
      { url: 'file:///etc/passwd', title: '' },
    ];
    expect(
      parseSavedWindows([
        {
          tabs: [
            { internal: null, pinned: true, entries, index: 7 },
            { internal: null, pin: { url: 'https://a.example/first' }, entries, index: 0 },
            { internal: null, entries: [{ url: 'javascript:alert(1)' }], index: 0 },
            { internal: 'history', entries: [], index: 0 },
            { internal: 'settings', pinned: true, entries: [], index: 0 },
            { internal: 'downloads', pinned: 'yes', entries: [], index: 0 },
          ],
          active: 1,
          bounds: { x: 1, y: 2, width: 'wide', height: 4 },
        },
      ]),
    ).toEqual([
      {
        tabs: [
          {
            internal: null,
            // Saved before a pin had a page.
            pin: { url: 'https://a.example/', title: 'A' },
            entries: [{ url: 'https://a.example/', title: 'A' }],
            index: 0,
          },
          {
            internal: null,
            pin: { url: 'https://a.example/first', title: '' },
            entries: [{ url: 'https://a.example/', title: 'A' }],
            index: 0,
          },
          // And before tabs could be pinned.
          { internal: 'history', pin: null, entries: [], index: 0 },
          {
            internal: 'settings',
            pin: { url: 'gloren://settings', title: '' },
            entries: [],
            index: 0,
          },
          { internal: 'downloads', pin: null, entries: [], index: 0 },
        ],
        active: 1,
        bounds: null,
      },
    ]);
  });

  it.each([null, 'x', [null], [{}], [{ tabs: [null, 3] }]])('survives %j', (value) => {
    expect(parseSavedWindows(value)).toEqual([]);
  });
});

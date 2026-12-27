import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pageNoteId } from './note-names.ts';
import { ProfileStore, parseSavedWindows } from './store.ts';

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
            { internal: null, entries, index: 7 },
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
            pinned: false,
            entries: [{ url: 'https://a.example/', title: 'A' }],
            index: 0,
          },
          // Saved before tabs could be pinned.
          { internal: 'history', pinned: false, entries: [], index: 0 },
          { internal: 'settings', pinned: true, entries: [], index: 0 },
          { internal: 'downloads', pinned: false, entries: [], index: 0 },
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

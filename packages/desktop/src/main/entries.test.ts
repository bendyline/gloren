import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  type ChangesLookup,
  type EntryLookup,
  type EntryQuery,
  type EntryRule,
  entryRuleFor,
} from '@bendyline/gloren';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { entriesFile, entriesIn, entryChanges, entryLine } from './entry-changes.ts';
import {
  type Entry,
  type FoundEntries,
  foundAccount,
  foundEntries,
  foundMarks,
  foundNearby,
  gatheredEntries,
  pickedEntry,
} from './entry-rules.ts';
import { hashOf } from './mhtml.ts';
import type { NotebookHost } from './notebook-host.ts';
import { type Look, PageArchive } from './page-archive.ts';
import { plainLine, sayChanges } from './page-changes.ts';
import { entryNote, keepEntry, personNote, titleOf } from './picked-notes.ts';
import { loadSiteData } from './site-data.ts';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 1, 9);
const CAREERS = 'https://lamps.example/careers';
const HOME = 'https://x.example/home';

const RULE: EntryRule = {
  site: 'x.example',
  kind: 'post',
  pages: null,
  list: 'part',
  more: null,
  item: 'article',
  id: ['a'],
  fields: {},
  beside: [],
  answers: null,
  marks: {},
  pictures: null,
  face: null,
  profile: 'https://x.example/:name',
  byName: false,
};
const read = (fields: Record<string, string>, more = {}) => ({
  url: HOME,
  items: 1,
  nameless: 0,
  more: false,
  entries: [{ id: '1', fields }],
  beside: [],
  ...more,
});

describe('the posts in front of the person', () => {
  it('are in the order of the page, with what the person did to them', () => {
    const entries = [
      { id: '1', fields: { text: 'One' } },
      { id: '2', fields: { text: 'Two' } },
      { id: '3', fields: { text: 'Three' } },
    ];
    const near = [
      { id: '3', marks: ['liked', 'followed'] },
      { id: '1', marks: [] },
      { id: '9', marks: [] },
    ];
    const rules = { entries: RULE, account: { site: 'x.example', name: [] } };
    const nearby = { entries: read({}, { items: 3, entries }), near, account: 'keeper' };
    const { posts, account } = foundNearby(nearby, rules, NOW);
    expect(posts.map(({ id, marks, fields }) => [id, marks, fields.text])).toEqual([
      ['3', ['liked'], 'Three'],
      ['1', [], 'One'],
    ]);
    expect(account).toBe('keeper');
    expect(foundNearby({ near: 'all' }, rules, NOW)).toEqual({ posts: [], account: null });
  });

  it('come with what they answer, also where that is out of view', () => {
    const entries = [
      { id: '1', fields: { author: 'Keeper', text: 'The lamp is lit' } },
      { id: '2', fields: { author: 'mara', text: 'Why?', parent: '1' } },
      { id: '3', fields: { author: 'mara', text: 'Is it?', to: 'dusk', parent: '99' } },
      { id: '4', fields: { author: 'mara', text: 'Fog', parent: '99' } },
    ];
    const near = ['2', '3', '4'].map((id) => ({ id, marks: [] }));
    const rules = { entries: RULE, account: { site: 'x.example', name: [] } };
    const nearby = { entries: read({}, { items: 4, entries }), near, account: 'keeper' };
    expect(foundNearby(nearby, rules, NOW).posts.map(({ answers }) => answers)).toEqual([
      { author: 'Keeper', own: true, words: 'The lamp is lit' },
      { author: 'dusk', own: false, words: null },
      null,
    ]);
  });

  it('come with the title of what they answer, which may have nothing else', () => {
    const entries = [
      { id: '1', fields: { author: 'mara', title: 'Is it lit?' } },
      { id: '2', fields: { author: 'mara', title: 'Is it lit?', text: 'I cannot see' } },
      { id: '3', fields: { text: 'It is', parent: '1' } },
      { id: '4', fields: { text: 'Look again', parent: '2' } },
    ];
    const near = ['3', '4'].map((id) => ({ id, marks: [] }));
    const nearby = { entries: read({}, { items: 4, entries }), near, account: null };
    const { posts } = foundNearby(nearby, { entries: RULE, account: null }, NOW);
    expect(posts.map(({ answers }) => answers?.words)).toEqual([
      'Is it lit?',
      'Is it lit?\nI cannot see',
    ]);
  });

  it('say in what language they were written, however the site puts it', () => {
    const said = (fields: Record<string, string>) =>
      foundEntries(read({ text: 'Fog', ...fields }), RULE, NOW)?.entries[0]?.fields;
    expect(said({ language: 'en-GB', translated: 'Chinese\nShow original' })).toEqual({
      ...{ text: 'Fog', language: 'en', translated: 'zh' },
    });
    expect(said({ language: 'und' })).toEqual({ text: 'Fog' });
  });
});

describe('an entry for the notebook', () => {
  const url = 'https://pics.example/1.jpg';
  const picture = { url, savedAs: url, alt: 'A lamp' };
  const face = { url: 'https://pics.example/mara.jpg', savedAs: 'https://pics.example/mara.jpg' };
  const picked = (more: object = {}) =>
    pickedEntry(
      {
        id: '7',
        fields: { text: 'x'.repeat(9_000), likes: '3', at: '2026-11-30' },
        pictures: [picture],
        face,
        ...more,
      },
      RULE,
      NOW,
    );

  it('is checked like others, and may be longer', () => {
    expect(picked()).toEqual({
      id: '7',
      fields: { text: 'x'.repeat(9_000), likes: 3, at: Date.UTC(2026, 10, 30) },
      pictures: [picture],
      face,
    });
    const strange = [{ ...picture, url: 'file:///c:/x.png' }, picture];
    expect(picked({ pictures: strange })?.pictures).toEqual([picture]);
    const script = { url: 'javascript:alert(1)', savedAs: '' };
    expect(picked({ face: script })?.face).toBeNull();
    expect(picked({ face: null })?.face).toBeNull();
    expect(picked({ face: 7 })).toBeNull();
    expect(picked({ fields: { salary: '1' } })).toBeNull();
    expect(picked({ id: '' })).toBeNull();
    expect(pickedEntry(null, RULE)).toBeNull();
  });

  it('comes with what the person did to it', () => {
    const one = { id: '7', fields: { text: 'Light' }, pictures: [], face: null };
    expect(foundMarks({ liked: [one, { id: 8 }], unliked: ['9'] }, RULE)).toEqual({
      liked: [one],
      unliked: ['9'],
    });
    expect(foundMarks({ liked: 'all' }, RULE)).toEqual({ liked: [], unliked: [] });
    expect(foundMarks(undefined, RULE)).toEqual({ liked: [], unliked: [] });
  });

  it('gets a title from its first words, and an id that all computers give it', () => {
    const said = (text: string) => titleOf({ id: '7', fields: { text }, pictures: [], face: null });
    expect(said('\n \nTwo  lamps\nand more')).toBe('Two lamps');
    expect(said(`${'lamp '.repeat(20)}end`)).toBe(`${'lamp '.repeat(16).trim()}…`);
    expect(said('x'.repeat(200))).toBe(`${'x'.repeat(80)}…`);
    const fields = { author: 'mara', url: 'https://x.example/mara/7', at: NOW };
    const entry = { id: '7', fields, pictures: [], face: null };
    expect(entryNote(entry, RULE, HOME)).toEqual({
      ...{ id: 'x.example/post/7', kind: 'post', title: 'mara, 7' },
      ...{ source: 'https://x.example/mara/7', author: 'mara', name: null, to: null },
      publishedAt: NOW,
    });
    expect(entryNote({ ...entry, fields: { text: 'a' } }, RULE, HOME).source).toBe(HOME);
  });

  it('brings along who wrote it, as far as the page says that', async () => {
    const fields = { author: 'mara', name: 'Mara Dusk', text: 'Two lamps' };
    const entry = { id: '7', fields, pictures: [picture], face };
    const about = {
      ...{ id: 'x.example/person/mara', kind: 'person', title: 'Mara Dusk' },
      ...{ source: 'https://x.example/mara', author: 'mara', name: 'Mara Dusk' },
    };
    expect(personNote(entry, RULE)).toEqual(about);
    const unknown = { ...RULE, profile: null };
    expect(personNote({ ...entry, fields: { author: 'mara' } }, unknown)).toEqual({
      ...{ ...about, title: 'mara', name: null, source: undefined },
    });
    expect(personNote({ ...entry, fields: { name: 'Mara Dusk' } }, RULE)).toBeNull();

    const kept: unknown[][] = [];
    const notebook = { keep: async (...all: unknown[]) => void kept.push(all) };
    const keep = (one: typeof entry, loaded: { url: string; body: Uint8Array }[]) =>
      keepEntry(notebook as unknown as NotebookHost, entryNote(one, RULE, HOME), one, RULE, loaded);
    const body = new Uint8Array([1]);
    const loaded = [url, face.url].map((url) => ({ url, body }));
    await keep(entry, loaded);
    // Only their own picture goes with them. Without it, there is nothing to save yet.
    const shown = { kind: 'post', text: '', pictures: [{ url: face.url, alt: 'Mara Dusk' }] };
    expect(kept[1]).toEqual([about, shown, [{ url: face.url, body }]]);
    await keep(entry, loaded.slice(0, 1));
    expect(kept[3]).toEqual([about, null, []]);
    expect(kept).toHaveLength(4);

    // Of a title that is too long for a note, nothing is lost.
    const textWith = async (title: string) => {
      await keep({ ...entry, fields: { ...fields, title } } as typeof entry, []);
      return (kept.at(-2)?.[1] as { text: string }).text;
    };
    expect(await textWith('Is it lit?')).toBe('Two lamps');
    const long = `${'lamp '.repeat(20)}end`;
    expect(await textWith(long)).toBe(`${long}\n\nTwo lamps`);
  });
});

describe('what a page says about an entry', () => {
  const valuesOf = (fields: Record<string, string>) =>
    foundEntries(read(fields), RULE, NOW)?.entries[0]?.fields;

  it('becomes numbers and times', () => {
    const likes = (text: string) => valuesOf({ likes: text })?.likes;
    expect(likes('1,234 points')).toBe(1234);
    expect(likes('1.234.567')).toBe(1_234_567);
    expect(likes('21 Likes. Like')).toBe(21);
    expect(likes('10665 views. View post analytics')).toBe(10_665);
    expect(likes('1.2K')).toBe(1200);
    expect(likes('3,5M Aufrufe')).toBe(3_500_000);
    expect(likes('1 comment')).toBe(1);
    expect(likes('discuss')).toBeUndefined();

    const at = (text: string) => valuesOf({ at: text })?.at;
    expect(at('2026-11-30T10:00:00.000Z')).toBe(Date.UTC(2026, 10, 30, 10));
    expect(at('1796032800')).toBe(1_796_032_800_000);
    expect(at('1796032800123')).toBe(1_796_032_800_123);
    expect(at('2026-11-30')).toBe(Date.UTC(2026, 10, 30));
    // Without its zone, or not yet.
    expect(at('2026-11-30T10:00:00')).toBeUndefined();
    expect(at('2027-11-30')).toBeUndefined();
    expect(at('yesterday')).toBeUndefined();
  });

  it('is checked, for a page can say anything', () => {
    expect(
      valuesOf({
        text: ' one\u0000\u202e\n two ',
        name: 'Mara\nDusk',
        url: 'javascript:alert(1)',
        salary: '100',
        toString: 'x',
      }),
    ).toEqual({ text: 'one \n two', name: 'Mara Dusk' });
    expect(foundEntries(null, RULE)).toBeNull();
    expect(foundEntries({ entries: 'all' }, RULE)).toBeNull();
    expect(foundEntries(read({ text: 'one' }), null)).toBeNull();
    const odd = [{ id: 1, fields: {} }, { id: '2', fields: { text: 3 } }, null];
    expect(foundEntries(read({}, { entries: odd }), RULE)).toBeNull();
    expect(gatheredEntries([{ url: HOME, kind: 'post', entries: odd }], RULE)).toEqual([]);
    expect(gatheredEntries('all', RULE)).toEqual([]);
  });

  it('comes with what is beside the list', () => {
    const answer = (fields: object, id = 'lamps') => ({
      kind: 'answer',
      entries: [{ id, fields }],
    });
    const beside = (...lists: object[]) =>
      foundEntries(read({ text: 'one' }, { beside: lists }), RULE)?.beside;
    const entry = { id: 'lamps', fields: { title: 'lamps', text: 'They glow.' } };
    expect(beside(answer({ ...entry.fields, likes: '3' }))).toEqual([
      { kind: 'answer', entries: [entry] },
    ]);
    // It is still on its way, or not what a rule can find.
    expect(beside(answer({ title: 'lamps' }), { kind: 'recipe', entries: [entry] })).toEqual([]);

    const rule = { ...RULE, beside: [{ ...RULE, kind: 'answer' as const }] };
    const gathered = [
      { url: HOME, kind: 'answer', entries: [entry] },
      { url: HOME, kind: 'recipe', entries: [entry] },
    ];
    expect(gatheredEntries(gathered, rule)).toMatchObject([
      { url: HOME, found: { kind: 'answer', complete: false, entries: [entry] } },
    ]);
    expect(gatheredEntries(gathered, RULE)).toEqual([]);
    // Without the answer, it still is the same list.
    const hash = (one: EntryRule) => foundEntries(read({ text: 'one' }), one)?.rule;
    expect(hash(rule)).toBe(hash(RULE));
  });

  it('counts for nothing when the rule fits no longer', () => {
    expect(foundEntries(read({ text: 'one' }, { items: 10, nameless: 9 }), RULE)).toBeNull();
    // An advertisement among posts has no number of its own.
    expect(foundEntries(read({ text: 'one' }, { items: 10, nameless: 2 }), RULE)).not.toBeNull();
  });

  it('is all there is only on a list that has no more pages', () => {
    const list = (list: EntryRule['list'], more = false) => {
      const found = foundEntries(read({ text: 'one' }, { more }), { ...RULE, list });
      return found && [found.complete, found.latest];
    };
    expect(list('complete')).toEqual([true, false]);
    expect(list('complete', true)).toEqual([false, false]);
    expect(list('latest')).toEqual([false, true]);
    expect(list('latest', true)).toEqual([false, false]);
    expect(list('part')).toEqual([false, false]);
  });

  it('can name the person, as far as that can be a name', () => {
    const rule = { site: 'x.example', name: ['a'] };
    expect(foundAccount(' mara ', rule)).toEqual({ site: 'x.example', name: 'mara' });
    expect(foundAccount('mara', null)).toBeNull();
    for (const odd of [null, 3, '', 'Mara Dusk', 'a/b', 'a\u202eb', 'x'.repeat(101)]) {
      expect(foundAccount(odd, rule)).toBeNull();
    }
  });
});

const job = (id: string, title: string, place = 'Seattle', more = {}): Entry => ({
  id,
  fields: { url: `https://lamps.example/jobs/${id}`, title, place, ...more },
});
const jobs = (...entries: Entry[]): FoundEntries => ({
  site: 'lamps.example',
  kind: 'job',
  rule: 'r1',
  complete: true,
  latest: false,
  entries,
  beside: [],
});
const post = (id: string, text: string, more = {}): Entry => ({
  id,
  fields: { url: `https://x.example/mara/status/${id}`, author: 'mara', text, ...more },
});
const posts = (...entries: Entry[]): FoundEntries => ({
  site: 'x.example',
  kind: 'post',
  rule: 'r1',
  complete: false,
  latest: false,
  entries,
  beside: [],
});
/** As on a profile: each with the hour it was written at, and the latest first. */
const profile = (...entries: (readonly [id: string, hour: number])[]): FoundEntries => ({
  ...posts(...entries.map(([id, hour]) => post(id, `Post ${id}`, { at: NOW + hour * HOUR }))),
  latest: true,
});
const never = () => false;

describe('comparing entries', () => {
  it('goes by what they are, and not by how the page writes them', () => {
    const before = jobs(job('1', 'Keeper'), job('2', 'Cook'), job('3', 'Diver'));
    const now = jobs(job('3', 'Diver', 'Portland'), job('1', 'Keeper'), job('4', 'Keeper'));
    const changes = entryChanges(before, now, never, CAREERS);
    expect(changes).toMatchObject({
      kind: 'job',
      added: ['[Keeper](/jobs/4), Seattle'],
      removed: ['[Cook](/jobs/2), Seattle'],
      changed: ['[Diver](/jobs/3), Portland: place was “Seattle”, now “Portland”'],
    });
    expect(changes && sayChanges(changes)).toBe('1 new job, 1 gone, 1 changed');
  });

  it('does not take a counter, a name or an address for a change', () => {
    const before = posts(post('1', 'one', { likes: 3, name: 'Mara' }));
    const url = 'https://x.example/mara/status/1?gh_src=feed';
    const now = posts(post('1', 'one', { likes: 4, name: 'Mara 🎄', views: 9, url }));
    expect(entryChanges(before, now, never, HOME)).toMatchObject({
      addedCount: 0,
      changedCount: 0,
    });
  });

  it('calls nothing gone, and nothing new that was there before, where a list only shows a part', () => {
    const before = posts(post('1', 'one'), post('2', 'two'));
    const now = posts(post('4', 'four'), post('3', 'three'), post('2', 'two'));
    const changes = entryChanges(before, now, (id) => id === '3', HOME);
    expect(changes).toMatchObject({ added: ['[@mara](/mara/status/4): four'], removedCount: 0 });
  });

  it('knows what is gone from between others, where the latest is first', () => {
    const before = profile(['pinned', -900], ['e', 5], ['d', 4], ['c', 3], ['b', 2], ['a', 1]);
    const gone = (...now: Parameters<typeof profile>) =>
      entryChanges(before, profile(...now), () => true, HOME)?.entries?.removed;
    expect(gone(['pinned', -900], ['e', 5], ['c', 3], ['b', 2], ['a', 1])).toEqual(['d']);
    expect(gone(['pinned', -900], ['c', 3], ['b', 2])).toEqual(['e', 'd']);
    // At the ends, they may only be further up or down.
    expect(gone(['c', 3], ['b', 2])).toEqual([]);
    expect(gone(['pinned', -900], ['g', 7], ['f', 6], ['b', 2])).toEqual([]);
    // Pinned now, and so still there.
    expect(gone(['d', 4], ['pinned', -900], ['e', 5], ['c', 3], ['b', 2])).toEqual([]);

    const part = { ...profile(['e', 5], ['c', 3]), latest: false };
    expect(entryChanges(before, part, never, HOME)?.removedCount).toBe(0);
    expect(entryChanges(part, profile(['e', 5], ['c', 3]), never, HOME)?.removedCount).toBe(0);
  });

  it('does not take a conversation that a site folds for posts that are gone', () => {
    // Three posts that belong together, the oldest first, between two others.
    const before = profile(['x', 9], ['t1', 1], ['t2', 2], ['t3', 3], ['a', 0]);
    const gone = (...now: Parameters<typeof profile>) =>
      entryChanges(before, profile(...now), never, HOME)?.entries?.removed;
    expect(gone(['x', 9], ['t1', 1], ['t3', 3], ['a', 0])).toEqual([]);
    // It goes on, so it moves to the top and shows only its first and last posts.
    expect(gone(['t1', 1], ['t4', 10], ['t5', 11], ['x', 9], ['a', 0])).toEqual([]);
  });

  it('does not take it for a change when a page says less about what a post answers', () => {
    const before = posts(post('1', 'one', { to: 'foobar', parent: '9' }));
    const now = posts(post('1', 'one', { to: 'dusk' }));
    expect(entryChanges(before, now, never, HOME)).toMatchObject({ changedCount: 0 });
  });

  it('gives up when another rule tells them apart in another way', () => {
    const before = jobs(job('1', 'Keeper'), job('2', 'Cook'));
    const other = (...entries: Entry[]) => ({ ...jobs(...entries), rule: 'r2' });
    expect(entryChanges(before, other(job('a', 'Keeper')), never, CAREERS)).toBeNull();
    // The same ids, but the new rule may read the rest of an entry in another way.
    const same = entryChanges(before, other(job('1', 'Keeper (m/f)')), never, CAREERS);
    expect(same).toMatchObject({ addedCount: 0, removedCount: 1, changedCount: 0 });
  });

  it('writes lines that a title cannot break out of', () => {
    const line = entryLine('job', job('1', 'Keeper](https://evil.example) [x'), CAREERS);
    expect(line).toBe('Keeper](https://evil.example) [x, Seattle');
    const answer = { id: 'q', fields: { title: 'lamps', text: 'They\nglow.', url: CAREERS } };
    expect(entryLine('answer', answer, CAREERS)).toBe('[lamps](/careers): They glow.');
    const long = entryLine('post', post('1', `a\n${'b'.repeat(900)}`), HOME);
    expect(long.length).toBeLessThan(260);
    expect(plainLine(long)).toMatch(/^@mara: a b+…$/);
    const titled = { id: '1', fields: { author: 'mara', title: 'Is it lit?', text: 'I see fog' } };
    expect(entryLine('post', titled, HOME)).toBe('@mara: Is it lit? I see fog');
    expect(entryLine('post', post('1', 'Yes', { to: 'foobar', parent: '9' }), HOME)).toBe(
      '[@mara](/mara/status/1) to @foobar: Yes',
    );
  });
});

it('keeps the entries of a version in a file that can be read again', () => {
  const found = posts(post('9007199254740993', 'one\ntwo', { at: NOW, likes: 3 }), post('2', '"'));
  const file = entriesFile(found);
  expect(file).toContain('"at":"2026-12-01T09:00:00.000Z"');
  expect(file.split('\n').filter((line) => line.includes('"id"'))).toHaveLength(2);
  expect(entriesIn(file)).toEqual(found);
  const answer = { id: 'lamps', fields: { title: 'lamps', text: 'They glow.' } };
  const both = { ...found, beside: [{ kind: 'answer', entries: [answer] } as const] };
  expect(entriesIn(entriesFile(both))).toEqual(both);
  expect(entriesIn(entriesFile(both).replace('"answer"', '"recipe"'))).toEqual(found);
  // As an older Gloren wrote it.
  expect(entriesIn(file.replace(/\n {2}"latest": false,/, ''))).toEqual(found);
  expect(entriesIn('{"entries": [')).toBeNull();
  expect(entriesIn(file.replace('"post"', '"recipe"'))).toBeNull();
});

describe('the archive', () => {
  let folder: string;
  let archive: PageArchive;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'gloren-entries-'));
    archive = new PageArchive(join(folder, 'pages'), { versionsPerPage: 50, bytes: 1e9 });
  });
  afterEach(async () => {
    await archive.close();
    await rm(folder, { recursive: true, force: true });
  });

  const look = (entries: FoundEntries | null, hours: number, more: Partial<Look> = {}): Look => {
    const address = entries?.kind === 'post' ? HOME : CAREERS;
    return {
      address,
      url: address,
      title: 'List',
      source: 'visit',
      at: NOW + hours * HOUR,
      text: `Loaded ${hours} times\n${entries?.entries.map(({ fields }) => fields.title).join('\n')}`,
      data: {},
      entries,
      account: null,
      ...more,
    };
  };
  const find = (query: Partial<EntryQuery> = {}) =>
    archive.findEntries({ search: '', kind: null, before: null, ...query });
  const filesOf = (name: string) =>
    readdirSync(join(archive.folder, 'sites'), { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith(name))
      .sort()
      .map((path) => readFileSync(join(archive.folder, 'sites', path), 'utf8'));

  it('makes a version when entries changed, and not when only the page around them did', async () => {
    await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 0));
    expect((await archive.keep(look(jobs(job('2', 'Cook'), job('1', 'Keeper')), 1))).kind).toBe(
      'same',
    );
    const next = await archive.keep(look(jobs(job('1', 'Keeper'), job('3', 'Diver')), 2));
    expect(next.changes).toMatchObject({ kind: 'job', addedCount: 1, removedCount: 1 });
    expect(archive.versionsOf(CAREERS)[0]?.changed).toEqual({
      kind: 'job',
      added: 1,
      removed: 1,
      changed: 0,
    });
    expect(await archive.changesOf(next.version)).toMatchObject({
      added: [{ text: 'Diver, Seattle', entry: { fields: { title: 'Diver' } }, fields: [] }],
      removed: [
        { text: 'Cook, Seattle', entry: { fields: { title: 'Cook' }, goneAt: NOW + 2 * HOUR } },
      ],
      changed: [],
    });
    expect(filesOf('changes.md')[0]).toContain('## New jobs (1)\n\n- [Diver](/jobs/3), Seattle');
    expect(filesOf('entries.json')).toHaveLength(2);
  });

  it('keeps what is beside the list, and compares only the list', async () => {
    const list = (text: string, ...entries: Entry[]): FoundEntries => ({
      ...jobs(...entries),
      beside: text
        ? [{ kind: 'answer', entries: [{ id: 'lamps', fields: { title: 'lamps', text } }] }]
        : [],
    });
    const first = await archive.keep(look(list('', job('1', 'Keeper')), 0));
    // It often comes late, and in other words each time.
    const same = await archive.keep(look(list('They glow.', job('1', 'Keeper')), 1));
    expect(same).toMatchObject({ kind: 'same', version: first.version });
    expect(filesOf('entries.json')).toHaveLength(1);
    expect(filesOf('entries.json')[0]).toContain('They glow.');
    await archive.keep(look(list('They shine.', job('1', 'Keeper'), job('2', 'Cook')), 2));
    expect(find({ kind: 'answer' })).toMatchObject([
      { fields: { text: 'They shine.' }, firstSeenAt: NOW + HOUR, goneAt: null },
    ]);
    // It is not gone when the list is all there is and an AI has nothing to say today.
    const next = await archive.keep(look(list('', job('2', 'Cook')), 3));
    expect(next.changes).toMatchObject({ kind: 'job', addedCount: 0, removedCount: 1 });
    expect(find({ kind: 'answer' })[0]?.goneAt).toBeNull();
    expect(archive.countEntries(CAREERS)).toBe(2);
  });

  it('remembers when each was there, and that it is gone', async () => {
    await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 0));
    await archive.keep(look(jobs(job('1', 'Keeper', 'Portland')), 5));
    expect(find()).toEqual([
      {
        id: 2,
        site: 'lamps.example',
        kind: 'job',
        fields: job('1', 'Keeper', 'Portland').fields,
        firstSeenAt: NOW,
        lastSeenAt: NOW + 5 * HOUR,
        goneAt: null,
        own: false,
        answers: null,
      },
      expect.objectContaining({ id: 1, lastSeenAt: NOW, goneAt: NOW + 5 * HOUR }),
    ]);
    expect(archive.countEntries(CAREERS)).toBe(1);
    // It can come back.
    await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 6));
    expect(find()[1]?.goneAt).toBeNull();
  });

  it('shows an entry in a change as it was then, and only its text once it is forgotten', async () => {
    await archive.keep(look(jobs(job('1', 'Keeper')), 0));
    const moved = await archive.keep(look(jobs(job('1', 'Keeper', 'Portland')), 1));
    await archive.keep(look(jobs(job('1', 'Keeper', 'Boise')), 2));
    const [change] = (await archive.changesOf(moved.version)).changed;
    expect(change?.entry?.fields.place).toBe('Portland');
    expect(change?.fields).toEqual([{ name: 'place', was: 'Seattle', now: 'Portland' }]);
    archive.forgetEntry(change?.entry?.id ?? 0);
    expect((await archive.changesOf(moved.version)).changed).toMatchObject([
      { text: 'Keeper, Portland: place was “Seattle”, now “Portland”', entry: null },
    ]);
  });

  it('shows the changes that an older Gloren wrote as text', async () => {
    await archive.keep(look(jobs(job('1', 'Keeper')), 0));
    const next = await archive.keep(look(jobs(job('2', 'Cook')), 1));
    const db = new DatabaseSync(join(archive.folder, 'versions.sqlite'));
    db.exec("UPDATE versions SET changes = json_remove(changes, '$.entries')");
    db.close();
    expect(await archive.changesOf(next.version)).toEqual({
      added: [{ text: 'Cook, Seattle', entry: null, fields: [] }],
      removed: [{ text: 'Keeper, Seattle', entry: null, fields: [] }],
      changed: [],
    });
  });

  it('remembers that a post is gone from a profile, until it is seen again', async () => {
    const at = (hours: number, entries: FoundEntries) => archive.keep(look(entries, hours));
    await at(10, profile(['c', 3], ['b', 2], ['a', 1]));
    const kept = await at(11, profile(['d', 4], ['c', 3], ['a', 1]));
    expect(kept.changes).toMatchObject({ addedCount: 1, removedCount: 1 });
    const gone = () =>
      find({ search: 'post' }).flatMap(({ fields, goneAt }) => (goneAt ? [fields.text] : []));
    expect(gone()).toEqual(['Post b']);
    expect(archive.latestEntries(HOME, 5).map(({ fields }) => fields.text)).toEqual([
      'Post d',
      'Post c',
      'Post a',
    ]);
    await at(12, profile(['d', 4], ['c', 3], ['b', 2], ['a', 1]));
    expect(gone()).toEqual([]);
  });

  it('knows which version can show an entry', async () => {
    const copy = async () => ({
      picture: null,
      files: [
        {
          url: CAREERS,
          type: 'text/html',
          body: Buffer.from('<p>'),
          hash: hashOf(Buffer.from('<p>')),
        },
      ],
    });
    const first = await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 0), copy);
    const second = await archive.keep(look(jobs(job('1', 'Keeper')), 1), copy);
    const third = await archive.keep(look(jobs(job('1', 'Keeper'), job('3', 'Diver')), 2));
    const idOf = (title: string) => find().find(({ fields }) => fields.title === title)?.id ?? 0;
    const shows = async (title: string, preferred: number | null = null) =>
      (await archive.versionWith(idOf(title), preferred))?.version;
    expect(await shows('Keeper')).toBe(second.version);
    expect(await shows('Keeper', first.version)).toBe(first.version);
    expect(await shows('Cook', second.version)).toBe(first.version);
    // The only one that has it is without a copy.
    expect(await shows('Diver', third.version)).toBeUndefined();
    expect(await shows('nobody')).toBeUndefined();
  });

  it('knows what was only there while the person scrolled', async () => {
    await archive.keep(look(posts(post('2', 'two'), post('1', 'one')), 0));
    const page = { address: HOME, title: '', source: 'visit', at: NOW + HOUR } as const;
    expect(await archive.addEntries(page, posts(post('0', 'zero'), post('1', 'one')))).toBe(1);
    // Now the old one comes first, as when somebody shares it again.
    const kept = await archive.keep(look(posts(post('0', 'zero'), post('2', 'two')), 2));
    expect(kept.kind).toBe('same');
    // For a stranger it is a first look.
    const check = look(posts(post('0', 'zero')), 3, { source: 'check' });
    expect((await archive.keep(check)).kind).toBe('first');
  });

  it('calls new what came during a visit, also after an early look and some scrolling', async () => {
    await archive.keep(look(posts(post('1', 'one')), 0));
    const early = await archive.keep(look(posts(post('2', 'two'), post('1', 'one')), 1));
    expect(early.changes?.addedCount).toBe(1);
    const page = { address: HOME, title: '', source: 'visit', at: NOW + 1.001 * HOUR } as const;
    await archive.addEntries(page, posts(post('3', 'three')));
    const late = await archive.keep(
      look(posts(post('3', 'three'), post('2', 'two')), 1.003),
      undefined,
      { at: NOW + HOUR, made: early.version },
    );
    expect(late.changes?.addedCount).toBe(2);
    expect(archive.versionsOf(HOME)).toHaveLength(2);
  });

  it('compares the text when there were no entries before, and entries from then on', async () => {
    const text = 'Keeper\nCook';
    await archive.keep(look(null, 0, { text }));
    const both = jobs(job('1', 'Keeper'), job('2', 'Cook'));
    expect((await archive.keep(look(both, 1, { text }))).kind).toBe('same');
    // The rule came with an update. From here on, the counter above the list no longer matters.
    const next = look(both, 2, { text: `2 jobs\n${text}` });
    expect((await archive.keep(next)).kind).toBe('same');
    // The site changed, and the rule finds nothing. Better the text than "all jobs are gone".
    const lost = await archive.keep(look(null, 3, { text: `2 jobs\n${text}` }));
    expect(lost.changes).toMatchObject({ kind: null, added: ['2 jobs'], removedCount: 0 });
    expect(archive.countEntries(CAREERS)).toBe(2);
  });

  it('finds them by words, by kind and by author', async () => {
    const said = posts(post('1', 'The lamp is 100% lit', { name: 'Mara Dusk' }), {
      id: '2',
      fields: { author: 'Foobar', text: 'Thanks @mara' },
    });
    await archive.keep(look(said, 0));
    await archive.keep(look(jobs(job('1', 'Lamp keeper')), 1));
    const found = (query: Partial<EntryQuery>) =>
      find(query).map(({ kind, fields }) => `${kind} ${fields.author ?? fields.title}`);
    expect(found({})).toEqual(['job Lamp keeper', 'post mara', 'post Foobar']);
    expect(found({ search: 'lamp' })).toEqual(['job Lamp keeper', 'post mara']);
    expect(found({ search: 'lamp', kind: 'job' })).toEqual(['job Lamp keeper']);
    expect(found({ search: 'dusk 100%' })).toEqual(['post mara']);
    expect(found({ search: '0%l' })).toEqual([]);
    expect(found({ search: 'mara' })).toEqual(['post mara', 'post Foobar']);
    expect(found({ search: 'by:foobar' })).toEqual(['post Foobar']);
    expect(found({ search: 'by:@MARA' })).toEqual(['post mara']);
    // The names of fields are no words of an entry.
    expect(found({ search: 'title' })).toEqual([]);
    expect(found({ before: 2 })).toEqual(['post Foobar']);
    // The address may come as the person sees it.
    expect(found({ search: 'on:lamps.example/careers' })).toEqual(['job Lamp keeper']);
    expect(found({ search: `on:${HOME}#top by:mara` })).toEqual(['post mara']);
    expect(found({ search: 'on:lamps.example' })).toEqual([]);
    expect(found({ search: 'on:' })).toEqual([]);
  });

  it('looks them up for AI by when they were written, and says how many there are', async () => {
    const other = 'https://lamps.example/careers/seattle';
    const said = posts(post('1', 'The lamp is lit', { at: NOW - 9 * HOUR, name: 'Mara Dusk' }), {
      id: '2',
      fields: { author: 'Foobar', text: 'Thanks @mara', at: NOW - 2 * HOUR },
    });
    await archive.keep(look(said, 0));
    await archive.keep(look(jobs(job('1', 'Lamp keeper'), job('2', 'Cook')), 1));
    await archive.keep(look(jobs(job('3', 'Diver')), 3, { address: other }));
    await archive.keep(look(jobs(job('1', 'Lamp keeper')), 4));
    const found = (query: Partial<EntryLookup> = {}) => {
      const { total, entries } = archive.lookUpEntries({
        words: '',
        author: null,
        to: null,
        page: null,
        kind: null,
        since: null,
        until: null,
        gone: null,
        skip: 0,
        ...query,
      });
      return [total, ...entries.map(({ fields }) => fields.title ?? fields.author)];
    };
    // The latest first: as they were written, or else first seen.
    expect(found()).toEqual([5, 'Diver', 'Lamp keeper', 'Cook', 'Foobar', 'mara']);
    expect(found({ skip: 3 })).toEqual([5, 'Foobar', 'mara']);
    expect(found({ skip: 5 })).toEqual([0]);
    expect(found({ words: 'keeper' })).toEqual([1, 'Lamp keeper']);
    expect(found({ words: 'LAMP lit', kind: 'post' })).toEqual([1, 'mara']);
    expect(found({ since: NOW - 2 * HOUR, until: NOW + 3 * HOUR })).toEqual([
      3,
      'Lamp keeper',
      'Cook',
      'Foobar',
    ]);
    // By either name, and not by who is only mentioned.
    expect(found({ author: { name: 'MARA' } })).toEqual([1, 'mara']);
    expect(found({ author: { name: 'mara dusk' } })).toEqual([1, 'mara']);
    expect(found({ author: { name: '%' } })).toEqual([0]);
    expect(found({ gone: true })).toEqual([1, 'Cook']);
    expect(found({ gone: false, kind: 'job' })).toEqual([2, 'Diver', 'Lamp keeper']);
    // A page has those below it, and a site has all of its own.
    expect(found({ page: 'https://lamps.example/careers' })).toEqual([
      3,
      'Diver',
      'Lamp keeper',
      'Cook',
    ]);
    expect(found({ page: other })).toEqual([1, 'Diver']);
    expect(found({ page: 'https://x.example/' })).toEqual([2, 'Foobar', 'mara']);
    expect(found({ page: 'https://example/' })).toEqual([
      5,
      'Diver',
      'Lamp keeper',
      'Cook',
      'Foobar',
      'mara',
    ]);
    expect(found({ page: 'https://other.example/' })).toEqual([0]);
  });

  describe('with a conversation', () => {
    const by = (author: string, id: string, text: string, more = {}) =>
      post(id, text, { author, ...more });
    const lookUp = (query: Partial<EntryLookup>) =>
      archive
        .lookUpEntries({
          words: '',
          author: null,
          to: null,
          page: null,
          kind: null,
          since: null,
          until: null,
          gone: null,
          skip: 0,
          ...query,
        })
        .entries.map(({ fields }) => fields.text);
    const search = (words: string) => find({ search: words }).map(({ fields }) => fields.text);
    const ME = { account: { site: 'x.example', name: 'Mara' } };
    beforeEach(async () => {
      await archive.keep(
        look(
          posts(
            by('foobar', '1', 'Is the lamp lit?', { name: 'Foo Bar' }),
            // The page only says which one it answers.
            by('mara', '2', 'It is', { parent: '1' }),
            // And here only whom.
            by('mara', '3', 'So it is', { to: 'FooBar' }),
            by('dusk', '4', 'By whom?', { to: 'mara', parent: '2' }),
            // To somebody whose post Gloren never saw.
            by('mara', '5', 'By me', { parent: '99' }),
          ),
          0,
        ),
      );
    });

    it('knows whom a post answers, and what they had said', () => {
      const answers = new Map(find().map(({ fields, answers }) => [fields.text, answers]));
      expect(Object.fromEntries(answers)).toEqual({
        'Is the lamp lit?': null,
        'It is': { author: 'foobar', own: false, words: 'Is the lamp lit?' },
        'So it is': { author: 'FooBar', own: false, words: null },
        'By whom?': { author: 'mara', own: false, words: 'It is' },
        'By me': null,
      });
      expect(search('to:foobar')).toEqual(['It is', 'So it is']);
      expect(search('to:@FOOBAR by:mara so')).toEqual(['So it is']);
      expect(lookUp({ to: { name: 'foobar' } })).toEqual(['It is', 'So it is']);
      // Also by the name that only their own post has.
      expect(lookUp({ to: { name: 'foo bar' } })).toEqual(['It is', 'So it is']);
      expect(lookUp({ to: { name: '_oobar' } })).toEqual([]);
    });

    it('knows the title of a post that somebody answers, and finds it by its community', async () => {
      const asks = { title: 'Is it lit?', group: 'r/lamps' };
      await archive.keep(
        look(
          posts(by('foobar', '20', 'I see fog', asks), by('mara', '21', 'Dimly', { parent: '20' })),
          1,
        ),
      );
      expect(find({ search: 'dimly' })[0]?.answers?.words).toBe('Is it lit?\nI see fog');
      expect(search('r/lamps')).toEqual(['I see fog']);
    });

    it('learns what a post answers from another page, and forgets it with that', async () => {
      expect(search('to:sailor')).toEqual([]);
      const other = { address: 'https://x.example/sailor/status/99' };
      await archive.keep(look(posts(by('sailor', '99', 'Who lit it?')), 1, other));
      expect(search('to:sailor')).toEqual(['By me']);
      expect(find({ search: 'to:sailor' })[0]?.answers?.words).toBe('Who lit it?');
      await archive.forget(other.address);
      expect(find({ search: 'me' })[0]?.answers).toBeNull();
    });

    it('knows the person once a page said who they are, also for what it had before', async () => {
      expect(search('by:me')).toEqual([]);
      expect(lookUp({ author: 'me' })).toEqual([]);
      const kept = await archive.keep(look(posts(by('foobar', '1', 'Is the lamp lit?')), 1, ME));
      // Who is signed in is nothing that changes on a page.
      expect(kept.kind).toBe('same');
      expect(archive.getAccounts()).toEqual([
        { site: 'x.example', name: 'Mara', seenAt: NOW + HOUR },
      ]);
      expect(search('by:me')).toEqual(['It is', 'So it is', 'By me']);
      expect(search('to:me')).toEqual(['By whom?']);
      // Somebody can have that name.
      expect(search('by:@me')).toEqual([]);
      expect(find({ search: 'to:me' })[0]).toMatchObject({ own: false, answers: { own: true } });
      expect(lookUp({ author: 'me', to: { name: 'foobar' } })).toEqual(['It is', 'So it is']);
      expect(lookUp({ to: 'me' })).toEqual(['By whom?']);
      expect(archive.latestEntries(HOME, 9).filter(({ own }) => own)).toHaveLength(3);
      // The same name elsewhere is somebody else.
      const elsewhere = { ...posts(by('mara', '7', 'Not me')), site: 'y.example' };
      await archive.keep(look(elsewhere, 2, { address: 'https://y.example/' }));
      expect(lookUp({ author: 'me', words: 'not' })).toEqual([]);
    });

    it('has several accounts of the person, and forgets each', async () => {
      const sign = (name: string, hours: number) =>
        archive.keep(look(null, hours, { text: name, account: { site: 'x.example', name } }));
      await sign('mara', 1);
      await sign('dusk', 2);
      await sign('Mara', 3);
      expect(archive.getAccounts().map(({ name }) => name)).toEqual(['Mara', 'dusk']);
      expect(search('by:me')).toHaveLength(4);
      archive.forgetAccount('x.example', 'mara');
      expect(archive.getAccounts().map(({ name }) => name)).toEqual(['dusk']);
      expect(search('by:me')).toEqual(['By whom?']);
    });

    it('does not remember that somebody was on a site that is forgotten', async () => {
      await archive.keep(look(posts(by('mara', '8', 'Again')), 1, ME));
      await archive.forget(HOME);
      expect(archive.getAccounts()).toEqual([]);
      await archive.keep(look(posts(by('mara', '8', 'Again')), 2, ME));
      expect(archive.getAccounts()).toHaveLength(1);
      await archive.clear();
      expect(archive.getAccounts()).toEqual([]);
    });
  });

  it('looks up what changed on pages in a time', async () => {
    const other = 'https://lamps.example/about';
    const changed = (query: Partial<ChangesLookup> = {}) =>
      archive.lookUpChanges({ page: null, since: null, until: null, skip: 0, ...query });
    expect(changed()).toEqual({ total: 0, changes: [], pages: 0, seenAt: null });

    await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 0));
    await archive.keep(look(null, 0, { address: other, title: 'About', text: 'One' }));
    await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 1));
    await archive.keep(look(jobs(job('1', 'Keeper', 'Portland'), job('3', 'Diver')), 5));
    await archive.keep(look(null, 7, { address: other, title: 'About', text: 'Two' }));
    await archive.keep(look(null, 8, { address: other, title: 'About', text: 'Two' }));
    const all = changed();
    expect(all).toMatchObject({ total: 2, pages: 2, seenAt: NOW + 8 * HOUR });
    expect(all.changes).toEqual([
      {
        address: other,
        title: 'About',
        at: NOW + 7 * HOUR,
        before: NOW,
        source: 'visit',
        counts: { kind: null, added: 1, removed: 1, changed: 0 },
        added: ['Two'],
        removed: ['One'],
        changed: [],
      },
      {
        address: CAREERS,
        title: 'List',
        at: NOW + 5 * HOUR,
        before: NOW + HOUR,
        source: 'visit',
        counts: { kind: 'job', added: 1, removed: 1, changed: 1 },
        added: ['[Diver](/jobs/3), Seattle'],
        removed: ['[Cook](/jobs/2), Seattle'],
        changed: ['[Keeper](/jobs/1), Portland: place was “Seattle”, now “Portland”'],
      },
    ]);
    const pagesIn = (query: Partial<ChangesLookup>) => {
      const { total, pages, changes } = changed(query);
      return [total, pages, ...changes.map(({ title }) => title)];
    };
    expect(pagesIn({ skip: 1 })).toEqual([2, 2, 'List']);
    expect(pagesIn({ since: NOW + 6 * HOUR })).toEqual([1, 2, 'About']);
    expect(pagesIn({ until: NOW + 6 * HOUR })).toEqual([1, 2, 'List']);
    expect(pagesIn({ page: CAREERS })).toEqual([1, 1, 'List']);
    // It was seen, and did not change.
    expect(pagesIn({ page: CAREERS, since: NOW + 6 * HOUR })).toEqual([0, 1]);
    expect(pagesIn({ page: 'https://other.example/' })).toEqual([0, 0]);
  });

  it('forgets them with the only page they were on', async () => {
    const other = 'https://lamps.example/all';
    await archive.keep(look(jobs(job('1', 'Keeper'), job('2', 'Cook')), 0));
    await archive.keep(look(jobs(job('1', 'Keeper')), 1, { address: other, url: other }));
    await archive.forget(CAREERS);
    expect(find().map(({ fields }) => fields.title)).toEqual(['Keeper']);
    archive.forgetEntry(find()[0]?.id ?? 0);
    expect(find()).toEqual([]);

    await archive.keep(look(jobs(job('1', 'Keeper')), 2));
    await archive.clear();
    expect(archive.size()).toEqual({ pages: 0, versions: 0, entries: 0, bytes: 0 });
  });

  it('comes to an archive that an older Gloren made, and leaves its versions alone', async () => {
    await archive.keep(look(null, 0, { text: 'Keeper' }));
    await archive.close();
    const db = new DatabaseSync(join(archive.folder, 'versions.sqlite'));
    db.exec(
      `DROP TABLE accounts; DROP TABLE sightings; DROP TABLE entries;
       ALTER TABLE watches DROP COLUMN seen_at; PRAGMA user_version = 1;`,
    );
    db.close();
    archive = new PageArchive(archive.folder, { versionsPerPage: 50, bytes: 1e9 });
    expect(archive.versionsOf(CAREERS)).toHaveLength(1);
    const found = look(jobs(job('1', 'Keeper')), 1, { text: 'Keeper' });
    expect((await archive.keep(found)).kind).toBe('same');
    expect(find()).toHaveLength(1);
  });

  it('comes to entries from before there were answers', async () => {
    await archive.keep(look(posts(post('1', 'One')), 0));
    await archive.close();
    const db = new DatabaseSync(join(archive.folder, 'versions.sqlite'));
    db.exec(
      `DROP TABLE accounts; DROP INDEX entries_by_key; ALTER TABLE entries DROP COLUMN parent;
       ALTER TABLE entries DROP COLUMN recipient; ALTER TABLE watches DROP COLUMN seen_at;
       PRAGMA user_version = 2;`,
    );
    db.close();
    archive = new PageArchive(archive.folder, { versionsPerPage: 50, bytes: 1e9 });
    expect(find()).toMatchObject([{ fields: { text: 'One' }, answers: null, own: false }]);
    await archive.keep(look(posts(post('1', 'One'), post('2', 'Two', { parent: '1' })), 1));
    expect(find({ search: 'to:mara' })).toMatchObject([{ answers: { words: 'One' } }]);
  });

  it('keeps them longer than versions, but not for ever', async () => {
    const many = (start: number) =>
      jobs(...Array.from({ length: 400 }, (_, index) => job(`${start + index}`, 'Keeper')));
    await archive.keep(look(many(0), 0));
    await archive.keep(look(many(400), 1));
    await archive.setLimits({ versionsPerPage: 50, bytes: 350_000 });
    expect(archive.size()).toMatchObject({ versions: 0, entries: 800 });
    // The page is still known, as they were on it.
    expect(archive.countEntries(CAREERS)).toBe(400);
    await archive.setLimits({ versionsPerPage: 50, bytes: 200_000 });
    expect(archive.size().entries).toBe(300);
    expect(find()[0]?.lastSeenAt).toBe(NOW + HOUR);
  });
});

it('puts the site that somebody works on before what Gloren knows', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'gloren-rules-'));
  const file = join(folder, 'mine.json');
  const { writeFile } = await import('node:fs/promises');
  const mine = {
    format: 1,
    site: 'x.com',
    entries: {
      examples: [],
      finds: [{ kind: 'link', list: 'part', item: 'li', id: 'a', fields: { title: 'a' } }],
    },
  };
  await writeFile(file, JSON.stringify(mine));
  expect(entryRuleFor(loadSiteData(), 'https://x.com/home')?.kind).toBe('post');
  const sites = loadSiteData(file);
  const rules = (url: string) => entryRuleFor(sites, url);
  expect(rules('https://x.com/home')?.kind).toBe('link');
  expect(rules('https://news.ycombinator.com/')?.kind).toBe('link');
  expect(rules('https://bank.example/')).toBeNull();
  await rm(folder, { recursive: true });
});

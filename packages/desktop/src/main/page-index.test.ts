import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { PageLookup } from '@bendyline/gloren';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Look, PageArchive, type TextIndex } from './page-archive.ts';
import { LastSaid } from './page-changes.ts';
import { INDEX_FILE, PageIndex, around } from './page-index.ts';
import { PageSearch } from './page-search.ts';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 9);
const ROOMY = { versionsPerPage: 50, bytes: 1_000_000_000 };
const LAMPS = 'https://lamps.example/news';
const PUMPS = 'https://pumps.example/guide';

let root: string;
let folder: string;
let archive: PageArchive;
let index: PageIndex;

/** The same as in its thread, only that everything waits for it. */
const here = (): TextIndex => ({
  get bytes() {
    return index.bytes;
  },
  follow: async (pages, erase) => {
    index.follow(pages, erase);
    finish();
  },
  clear: async () => index.clear(),
});
const finish = () => {
  let steps = 0;
  while (!index.work()) steps += 1;
  return steps;
};

/** Hears nothing, as when Gloren is closed at the wrong time. */
const deaf: TextIndex = { bytes: 0, follow: async () => {}, clear: async () => {} };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gloren-index-'));
  folder = join(root, 'pages');
  archive = new PageArchive(folder, ROOMY);
  index = new PageIndex(folder);
  archive.useIndex(here());
});
afterEach(async () => {
  index.close();
  await archive.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

const keep = (address: string, text: string, hours = 0, more: Partial<Look> = {}) =>
  archive.keep({
    address,
    url: address,
    title: 'News',
    source: 'visit',
    at: START + hours * HOUR,
    text,
    data: {},
    entries: null,
    account: null,
    ...more,
  });
const find = (words: string, more: Partial<PageLookup> = {}) =>
  index.find({ words, page: null, since: null, until: null, skip: 0, ...more });
const addresses = (words: string, more: Partial<PageLookup> = {}) =>
  find(words, more).found.map(({ address }) => address);
const texts = (words: string, more: Partial<PageLookup> = {}) =>
  find(words, more).found.flatMap((page) => page.texts.map(({ text }) => text));

/** Whether a word can still be read anywhere in the folder. */
const isOnDisk = (word: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true }).some(
    (file) =>
      file.isFile() &&
      readFileSync(join(file.parentPath, file.name)).toString('latin1').includes(word),
  );

describe('the index of pages', () => {
  it('finds a page by any text that it had, with the headings and the time', async () => {
    await keep(LAMPS, '# Lamps\n\n## Harbor\n\nThe old lantern was sold.\n\n## Town\n\nNo news.');
    await keep(LAMPS, '# Lamps\n\n## Harbor\n\nThe pier is closed.\n\n## Town\n\nNo news.', 5);
    await keep(PUMPS, 'A pump moves heat.', 6, { title: 'Pumps' });

    expect(find('Lantern').found).toEqual([
      {
        address: LAMPS,
        title: 'News',
        texts: [
          {
            headings: ['Lamps', 'Harbor'],
            text: expect.stringContaining('The old lantern was sold.'),
            from: START,
            seenAt: START,
            goneAt: START + 5 * HOUR,
            source: 'visit',
          },
        ],
      },
    ]);
    // What is still there is found once, however many versions have it.
    const [town] = find('town').found;
    expect(town?.texts).toMatchObject([{ from: START, seenAt: START + 5 * HOUR, goneAt: null }]);
    expect(addresses('pumps')).toEqual([PUMPS]);
    expect(find('zeppelin')).toEqual({ found: [], more: false, pages: 2, waiting: 0 });
  });

  it('puts first what has more of the words', async () => {
    for (let number = 0; number < 12; number += 1) {
      await keep(`https://a.example/${number}`, `Notes about boats, part ${number}.`, number);
    }
    await keep(LAMPS, 'A lantern for boats.', 20);
    await keep(PUMPS, 'A lantern for the harbor, and for boats in it.', 21);
    expect(addresses('harbor lantern')).toEqual([PUMPS, LAMPS]);
    expect(addresses('where did I read about the harbor?')).toEqual([PUMPS]);
  });

  it('gives a page once, and goes on where it stopped', async () => {
    for (let number = 0; number < 45; number += 1) {
      const text = number % 2 ? 'x' : 'Nothing to see.';
      await keep(`https://a.example/${number}`, `Lantern ${number}\n\n${text}`, number);
    }
    const all: string[] = [];
    for (const skip of [0, 20, 40]) {
      const { found, more } = find('lantern', { skip });
      expect([skip, found.length, more]).toEqual([skip, skip === 40 ? 5 : 20, skip !== 40]);
      all.push(...found.map(({ address }) => address));
    }
    expect(new Set(all).size).toBe(45);
    expect(find('lantern', { skip: 60 })).toMatchObject({ found: [], more: false });
  });

  it('leaves room for others beside a page with many versions', async () => {
    archive.useIndex(deaf);
    await archive.setLimits({ ...ROOMY, versionsPerPage: 300 });
    for (let number = 0; number < 210; number += 1) {
      await keep(LAMPS, `Lantern lantern number${number}`, number);
    }
    for (let number = 0; number < 5; number += 1) {
      await keep(`https://a.example/${number}`, `${'Much else. '.repeat(40)} A lantern.`);
    }
    index.close();
    index = new PageIndex(folder);
    finish();
    const found = addresses('lantern');
    expect(found[0]).toBe(LAMPS);
    expect(found).toHaveLength(6);
  });

  it('looks only at the pages and the time that it is asked for', async () => {
    await keep(LAMPS, '- Lantern sale\n- Pier');
    await keep(LAMPS, '- Lantern sale\n- Buoy', 24);
    await keep(LAMPS, '- Lantern sale\n- Buoy\n- Anchor', 48);
    await keep(PUMPS, 'Lantern oil', 48);
    const day = (number: number) => START + (number * 24 - 1) * HOUR;

    expect(addresses('lantern', { page: 'https://lamps.example/' })).toEqual([LAMPS]);
    expect(find('lantern', { page: 'https://other.example/' })).toMatchObject({ pages: 0 });
    // It is still there, and was there on the first day, too.
    expect(addresses('lantern', { until: day(1) })).toEqual([LAMPS]);
    expect(addresses('pier', { until: day(1) })).toEqual([LAMPS]);
    expect(addresses('pier', { since: day(1) })).toEqual([]);
    // It came later, on a page that was seen before.
    expect(addresses('anchor', { until: day(1) })).toEqual([]);
    expect(addresses('anchor', { since: day(2) })).toEqual([LAMPS]);
    expect(addresses('buoy', { since: day(1), until: day(2) })).toEqual([LAMPS]);
  });

  it('finds a word that is on every one of a few pages', async () => {
    await keep(LAMPS, 'Heat for lamps');
    await keep(PUMPS, 'Heat for pumps');
    expect(addresses('heat').sort()).toEqual([LAMPS, PUMPS]);
    // The other word is nowhere. The index alone would leave out the first one, too.
    expect(addresses('heat oslo').sort()).toEqual([LAMPS, PUMPS]);
    expect(addresses('the oslo')).toEqual([]);
  });

  it('has the same text of a visit and a check only once', async () => {
    await keep(LAMPS, 'A lantern', 0, { source: 'check' });
    await keep(LAMPS, 'A lantern', 1);
    await keep(LAMPS, 'A lantern', 2, { source: 'check' });
    expect(find('lantern').found[0]?.texts).toMatchObject([{ source: 'visit' }]);
  });

  it('keeps what an earlier look at the same visit had in common with older versions', async () => {
    await keep(LAMPS, '- Pier\n- Buoy');
    const { version } = await keep(LAMPS, '- Pier', 1);
    const later = {
      address: LAMPS,
      url: LAMPS,
      title: 'News',
      source: 'visit',
      at: START + 2 * HOUR,
      text: '- Anchor',
      data: {},
      entries: null,
      account: null,
    } as const;
    await archive.keep(later, undefined, { at: START + HOUR, made: version });
    expect(archive.versionsOf(LAMPS)).toHaveLength(2);
    // It was in the version that is not there any more, and is in the first one again.
    expect(find('pier').found[0]?.texts).toMatchObject([{ seenAt: START }]);
  });
});

describe('forgetting', () => {
  it('leaves no word of a page behind', async () => {
    await keep(LAMPS, '# Quillwort\n\nA zanzibarnightingale sang.', 0, { title: 'Xylophonicus' });
    await keep(LAMPS, '# Quillwort\n\nNobody sang.', 1, { title: 'Xylophonicus' });
    await keep(PUMPS, 'Something else entirely', 2);
    const words = ['uillwort', 'anzibarnightingale', 'ylophonicus'];
    expect(words.map(isOnDisk)).toEqual([true, true, true]);
    expect(addresses('zanzibarnightingale')).toEqual([LAMPS]);

    await archive.forget(LAMPS);
    expect(addresses('zanzibarnightingale quillwort')).toEqual([]);
    expect(words.map(isOnDisk)).toEqual([false, false, false]);
    expect(addresses('entirely')).toEqual([PUMPS]);

    await archive.clear();
    expect(isOnDisk('entirely')).toBe(false);
    expect(find('entirely')).toEqual({ found: [], more: false, pages: 0, waiting: 0 });
  });

  it('goes on after Gloren was closed too early', async () => {
    await keep(LAMPS, 'A zanzibarnightingale sang.');
    await keep(PUMPS, 'Something else');
    archive.useIndex(deaf);
    await archive.forget(LAMPS);
    // It is removed, but no step of erasing was done. The first page has the number 1.
    index.follow([1], true);
    index.close();
    index = new PageIndex(folder);
    expect(finish()).toBeGreaterThan(0);
    expect(isOnDisk('anzibarnightingale')).toBe(false);
  });

  it('counts even when the index did not hear of it', async () => {
    await keep(LAMPS, 'A lantern');
    archive.useIndex(deaf);
    await archive.forget(LAMPS);
    // The database gives the same number to the next page.
    await keep(PUMPS, 'A pump', 1);
    expect(find('lantern').found).toEqual([]);

    index.close();
    index = new PageIndex(folder);
    expect(find('pump')).toMatchObject({ found: [], waiting: 1 });
    finish();
    expect(find('pump')).toMatchObject({ found: [{ address: PUMPS }], waiting: 0 });
    expect(isOnDisk('lantern')).toBe(false);
  });
});

it('reads at the start only what is new', async () => {
  archive.useIndex(deaf);
  await keep(LAMPS, 'A lantern');
  await keep(PUMPS, 'A pump', 1);
  index.close();
  index = new PageIndex(folder);
  expect(find('pump').waiting).toBe(2);
  // What was seen last can be found first.
  index.work();
  expect([addresses('pump'), addresses('lantern')]).toEqual([[PUMPS], []]);
  index.work();
  expect(addresses('lantern')).toEqual([LAMPS]);

  index.close();
  index = new PageIndex(folder);
  expect(find('pump').waiting).toBe(0);
});

it('counts for the limit, and never costs more than its share', async () => {
  const text = (number: number) => `Lantern ${number}\n\n${`word${number} `.repeat(4_000)}`;
  for (let number = 0; number < 60; number += 1) {
    await keep(`https://a.example/${number}`, text(number), number);
  }
  const { bytes } = archive.size();
  expect(bytes).toBeGreaterThan(index.bytes);
  expect(index.bytes).toBeGreaterThan(50_000);
  // All pages would go if the index were not known to shrink with them. They go 20 at a time.
  await archive.setLimits({ ...ROOMY, bytes: Math.min(bytes / 2, index.bytes) });
  expect(archive.size().versions).toBe(20);
  // The oldest are gone, also from the index.
  expect(addresses('lantern', { page: 'https://a.example/0' })).toEqual([]);
  expect(addresses('word59')).toEqual(['https://a.example/59']);
});

it('takes every line from the last version that had it, under its headings', () => {
  const said = new LastSaid();
  said.take('# A\n\n## B\n\n- one, 3 hours ago\n- two');
  expect(said.take('# A\n\n## B\n\n- one, 5 hours ago\n- three\n\n## C\n\nfour')).toBe(
    '# A\n## B\n- three\n## C\nfour',
  );
  expect(said.take('# A\n\n- two\n- three\n\n|---|')).toBe('');
});

describe('the text around what was found', () => {
  const at = (passage: string, word: string) => {
    const start = passage.indexOf(word);
    return around(passage, { snippet: passage, ranges: [[start, start + word.length]] });
  };

  it('is its lines, and more of what follows than of what came before', () => {
    const lines = Array.from({ length: 60 }, (_, number) => `line ${number} ${'x'.repeat(20)}`);
    lines[30] = 'here is the lantern';
    const { text, line } = at(lines.join('\n'), 'lantern');
    expect(line).toBe('here is the lantern');
    expect(text.length).toBeLessThanOrEqual(700);
    expect(text).toContain(lines[45]);
    expect(text).toContain(lines[25]);
    expect(text).not.toContain(lines[15]);
  });

  it('is a part of a long line', () => {
    const long = `${'a '.repeat(1_000)}lantern ${'b '.repeat(1_000)}`;
    const { text, line } = at(`first\n${long}\nlast`, 'lantern');
    expect(line).toBe(long);
    expect(text).toMatch(/^….*lantern.*…$/);
    expect(text.length).toBe(702);
  });

  it('is found in a part of the passage, and is the beginning for a title', () => {
    const passage = 'one\ntwo\nthe lantern\nfour';
    expect(around(passage, { snippet: '…the lantern…', ranges: [[5, 12]] }).line).toBe(
      'the lantern',
    );
    expect(around(passage, { snippet: 'one\ntwo…', ranges: [] })).toEqual({
      text: passage,
      line: '',
    });
  });
});

describe('the thread of the index', () => {
  /** From the source, as Node runs it by itself. */
  const newThread = (workerData: string) =>
    new Worker(new URL('./search-thread.ts', import.meta.url), {
      workerData,
      execArgv: ['--conditions=@bendyline/source'],
    });
  const query: PageLookup = { words: 'lantern', page: null, since: null, until: null, skip: 0 };
  let search: PageSearch;
  beforeEach(() => {
    index.close();
    search = new PageSearch(folder, newThread);
    archive.useIndex(search);
  });
  afterEach(async () => {
    await search.close();
    // The others leave one behind, which is closed at the end.
    index = new PageIndex(folder);
  });
  const found = async () => (await search.find(query)).found.map(({ address }) => address);

  it('follows the archive, searches, forgets and clears', async () => {
    await keep(LAMPS, 'A lantern');
    search.start();
    await vi.waitFor(async () => expect(await found()).toEqual([LAMPS]));
    await keep(PUMPS, 'Another lantern', 1);
    expect((await found()).sort()).toEqual([LAMPS, PUMPS]);
    expect(search.bytes).toBeGreaterThan(0);
    await archive.forget(LAMPS);
    expect(await found()).toEqual([PUMPS]);
    await archive.clear();
    expect(await found()).toEqual([]);
  });

  it('makes a damaged index again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await keep(LAMPS, 'A lantern');
    writeFileSync(join(folder, INDEX_FILE), 'This is no database. '.repeat(500));
    search.start();
    await vi.waitFor(async () => expect(await found()).toEqual([LAMPS]), 5_000);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('starts with the first page, and not only to delete nothing', async () => {
    await rm(join(folder, INDEX_FILE), { force: true, maxRetries: 5 });
    await archive.clear();
    expect(readdirSync(folder)).not.toContain(INDEX_FILE);
    await keep(LAMPS, 'A lantern');
    await vi.waitFor(() => expect(readdirSync(folder)).toContain(INDEX_FILE), 5_000);
    expect(await found()).toEqual([LAMPS]);
  });

  it('is not needed to close', async () => {
    await search.close();
    await expect(search.find(query)).rejects.toThrow('cannot be searched');
  });
});

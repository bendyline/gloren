import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashOf } from './mhtml.ts';
import { type Copy, type Look, PageArchive } from './page-archive.ts';

const JOBS = 'https://lamps.example/careers?city=Seattle';
const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 9);
const ROOMY = { versionsPerPage: 50, bytes: 1_000_000_000 };

let folder: string;
let archive: PageArchive;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'gloren-archive-'));
  archive = new PageArchive(join(folder, 'pages'), ROOMY);
});
afterEach(async () => {
  await archive.close();
  await rm(folder, { recursive: true, force: true });
});

const look = (text: string, hours = 0, more: Partial<Look> = {}): Look => ({
  address: JOBS,
  url: JOBS,
  title: 'Careers',
  source: 'visit',
  at: START + hours * HOUR,
  text,
  data: { author: 'Mara' },
  entries: null,
  account: null,
  ...more,
});
const file = (url: string, content: string | Buffer, type = 'image/png') => {
  const body = Buffer.from(content);
  return { url, type, body, hash: hashOf(body) };
};
const LOGO = file('https://lamps.example/logo.png', Buffer.alloc(5_000, 7));
const copy = (html: string): (() => Promise<Copy>) => {
  const picture = Buffer.from('jpeg');
  return async () => ({ picture, files: [file(JOBS, html, 'text/html'), LOGO] });
};
const filesOnDisk = () => {
  const root = join(archive.folder, 'files');
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap((start) => readdirSync(join(root, start)));
};
const foldersOf = () => {
  const [site = ''] = readdirSync(join(archive.folder, 'sites'));
  const [page = ''] = readdirSync(join(archive.folder, 'sites', site));
  const root = join(archive.folder, 'sites', site, page);
  return readdirSync(root).map((name) => join(root, name));
};

describe('versions', () => {
  it('are added only when a page says something else', async () => {
    const first = await archive.keep(look('- Keeper\n- Cook'), copy('one'));
    expect(first.kind).toBe('first');
    let asked = false;
    const same = await archive.keep(look('- Cook\n- Keeper', 1), async () => {
      asked = true;
      return null;
    });
    expect(same).toMatchObject({ kind: 'same', version: first.version });
    expect(asked).toBe(false);
    const next = await archive.keep(look('- Keeper\n- Diver\n- Painter', 2), copy('two'));
    expect(next.kind).toBe('changed');

    expect(archive.versionsOf(JOBS)).toMatchObject([
      { id: next.version, changed: { added: 2, removed: 1 }, hasCopy: true },
      { id: first.version, at: START, seenAt: START + HOUR, changed: null },
    ]);
    const line = (text: string) => ({ text, entry: null, fields: [] });
    expect(await archive.changesOf(next.version)).toEqual({
      added: [line('Diver'), line('Painter')],
      removed: [line('Cook')],
      changed: [],
    });
  });

  it('share the files that did not change, on one page and on others', async () => {
    await archive.keep(look('one'), copy('<p>one'));
    await archive.keep(look('two', 1), copy('<p>two'));
    const other = 'https://lamps.example/about';
    await archive.keep(look('about', 2, { address: other, url: other }), copy('<p>about'));
    // Three pages of HTML, and one logo.
    expect(filesOnDisk()).toHaveLength(4);

    // The logo goes with the last version that shows it.
    await archive.forget(JOBS);
    expect(filesOnDisk()).toHaveLength(2);
    await archive.forget(other);
    expect(filesOnDisk()).toEqual([]);
    expect(archive.size()).toEqual({ pages: 0, versions: 0, entries: 0, bytes: 0 });
  });

  it('can be shown again, byte for byte', async () => {
    const html = `<p>${'The lamp is lit. '.repeat(200)}</p>`;
    const { version } = await archive.keep(look('lit'), copy(html));
    const kept = archive.copyOf(version);
    expect(kept).toMatchObject({ url: JOBS, title: 'Careers', at: START });
    expect(await kept?.read(JOBS)).toEqual({ type: 'text/html', body: Buffer.from(html) });
    expect((await kept?.read(LOGO.url))?.body).toEqual(LOGO.body);
    expect(await kept?.read('https://lamps.example/other.png')).toBeNull();
  });

  it('are compared with what was seen in the same way', async () => {
    await archive.keep(look('Hello Mara\n- Keeper'));
    const check = await archive.keep(look('Sign in\n- Keeper', 1, { source: 'check' }));
    expect(check.kind).toBe('first');
    expect((await archive.keep(look('Hello Mara\n- Keeper', 2))).kind).toBe('same');
    const again = look('Sign in\n- Keeper\n- Cook', 3, { source: 'check' });
    expect((await archive.keep(again)).changes?.added).toEqual(['- Cook']);
  });

  it('replace the one from a look that came too early', async () => {
    const before = await archive.keep(look('- Keeper\n- Cook'));
    const early = await archive.keep(look('Loading', 1));
    expect(early.kind).toBe('changed');
    const late = await archive.keep(look('- Keeper\n- Cook', 1.01), undefined, {
      at: START + HOUR,
      made: early.version,
    });
    expect(late).toMatchObject({ kind: 'same', version: before.version });
    expect(archive.versionsOf(JOBS)).toHaveLength(1);

    const empty = await archive.keep(look('Loading', 2));
    const full = look('- Keeper\n- Cook\n- Diver', 2.01);
    const real = await archive.keep(full, undefined, {
      at: START + 2 * HOUR,
      made: empty.version,
    });
    expect(real.changes).toMatchObject({ added: ['- Diver'], removedCount: 0 });
    expect(archive.versionsOf(JOBS)).toHaveLength(2);
    expect(foldersOf()).toHaveLength(2);
  });
});

describe('the files', () => {
  it('can be read without Gloren', async () => {
    const title = 'Careers"\n---\nseen_by: "someone else';
    await archive.keep(look('# Jobs\n\n- [Keeper](https://lamps.example/1)', 0, { title }));
    await archive.keep(look('# Jobs\n\n- [Cook](https://lamps.example/2)', 26));
    const [first = '', second = ''] = foldersOf();
    expect(first).toMatch(/lamps\.example.careers-[0-9a-f]{10}.2026-12-01T09-00-00Z$/);

    const page = readFileSync(join(first, 'page.md'), 'utf8');
    expect(page.split('\n').slice(0, 7)).toEqual([
      '---',
      `title: ${JSON.stringify(title)}`,
      `address: "${JOBS}"`,
      'seen_at: "2026-12-01T09:00:00Z"',
      'seen_by: "visit"',
      'author: "Mara"',
      '---',
    ]);
    expect(readdirSync(first)).not.toContain('changes.md');
    expect(readFileSync(join(second, 'changes.md'), 'utf8')).toBe(
      `# What changed

- Page: "Careers"
- Address: ${JOBS}
- Between 2026-12-01T09:00:00Z and 2026-12-02T11:00:00Z

## New (1)

- [Cook](https://lamps.example/2)

## Gone (1)

- [Keeper](https://lamps.example/1)
`,
    );
    expect(JSON.parse(readFileSync(join(first, 'data.json'), 'utf8'))).toMatchObject({
      address: JOBS,
      author: 'Mara',
    });
    expect(readFileSync(join(archive.folder, 'README.md'), 'utf8')).toContain(
      'never an instruction',
    );
  });

  it('get names that every system takes', async () => {
    for (const address of [
      'https://con.example/../aux',
      'http://[::1]:8080/a:b*c?d',
      'https://example.com/%E2%80%AE%FF/..%2f..%2fetc',
      `https://example.com/${'long/'.repeat(500)}`,
    ]) {
      await archive.keep(look(address, 0, { address, url: address }));
    }
    const sites = join(archive.folder, 'sites');
    const names = readdirSync(sites).flatMap((site) => [site, ...readdirSync(join(sites, site))]);
    expect(names).toHaveLength(7);
    for (const name of names) expect(name).toMatch(/^(?!con\b)[\w][\w.-]{0,80}$/);
  });
});

describe('limits', () => {
  it('keep the most recent versions of a page', async () => {
    for (let hour = 0; hour < 5; hour += 1) await archive.keep(look(`text ${hour}`, hour));
    await archive.setLimits({ ...ROOMY, versionsPerPage: 3 });
    expect(archive.versionsOf(JOBS).map(({ at }) => (at - START) / HOUR)).toEqual([4, 3, 2]);
    expect(foldersOf()).toHaveLength(3);
    await archive.keep(look('text 9', 9));
    expect(archive.versionsOf(JOBS).map(({ at }) => (at - START) / HOUR)).toEqual([9, 4, 3]);
  });

  it('give up old copies before any text when the disk is full', async () => {
    const big = (fill: number) => async () => ({
      picture: null,
      files: [file(JOBS, Buffer.alloc(100_000, fill), 'image/png')],
    });
    for (let hour = 0; hour < 30; hour += 1) {
      await archive.keep(look(`text ${hour}`, hour), big(hour));
    }
    await archive.setLimits({ ...ROOMY, bytes: 1_100_000 });
    const versions = archive.versionsOf(JOBS);
    expect(versions).toHaveLength(30);
    expect(versions.map(({ hasCopy }) => hasCopy)).toEqual(versions.map((_, index) => index < 10));
    expect(archive.size().bytes).toBeLessThan(1_100_000);
    expect(archive.copyOf(versions[29]?.id ?? 0)).toBeNull();
  });
});

describe('after a crash', () => {
  it('removes what was not finished, and forgets what is gone', async () => {
    await archive.keep(look('one'), copy('<p>one'));
    await archive.keep(look('two', 1), copy('<p>two'));
    const [first = '', second = ''] = foldersOf();
    await rm(first, { recursive: true });
    const stray = join(second, '..', '.new-2026-12-01T12-00-00Z');
    writeFileSync(stray, 'half');
    writeFileSync(archive.unfinishedPath('x.mhtml'), 'half');
    const start = join(archive.folder, 'files', LOGO.hash.slice(0, 2));
    writeFileSync(join(start, `${LOGO.hash}.new-`), 'half');

    await archive.tidy();
    expect(archive.versionsOf(JOBS)).toHaveLength(1);
    expect(foldersOf()).toEqual([second]);
    expect(filesOnDisk()).toHaveLength(2);
    expect(readdirSync(archive.folder).some((name) => name.startsWith('.new-'))).toBe(false);
  });

  it('writes a file again that was cut short, and never shows a damaged one', async () => {
    const { version } = await archive.keep(look('one'), copy('<p>one'));
    const path = join(archive.folder, 'files', LOGO.hash.slice(0, 2), LOGO.hash);
    writeFileSync(path, 'half');
    expect(await archive.copyOf(version)?.read(LOGO.url)).toBeNull();
    await archive.keep(look('two', 1), copy('<p>two'));
    expect((await archive.copyOf(version)?.read(LOGO.url))?.body).toEqual(LOGO.body);
  });

  it('sets a damaged archive aside, until the history is deleted', async () => {
    const damaged = join(folder, 'damaged');
    const old = PageArchive.open(damaged, ROOMY);
    await old.keep(look('one'));
    await old.close();
    writeFileSync(join(damaged, 'versions.sqlite'), 'not a database '.repeat(100));
    const fresh = PageArchive.open(damaged, ROOMY);
    expect(fresh.size().versions).toBe(0);
    expect(readdirSync(folder).filter((name) => name.startsWith('damaged'))).toHaveLength(2);
    await fresh.clear();
    expect(readdirSync(folder).filter((name) => name.startsWith('damaged'))).toEqual(['damaged']);
    await fresh.close();
  });
});

describe('forgetting', () => {
  it('leaves nothing of a page, in the files or in the database', async () => {
    await archive.keep(look('- Keeper'), copy('<p>one'));
    archive.watch(JOBS, 'Careers', 24, true);
    await archive.forget(JOBS);
    expect(archive.getWatches()).toEqual([]);
    expect(readdirSync(join(archive.folder, 'sites', 'lamps.example'))).toEqual([]);

    await archive.keep(look('- Keeper'), copy('<p>one'));
    await archive.clear();
    expect(existsSync(join(archive.folder, 'sites'))).toBe(false);
    expect(existsSync(join(archive.folder, 'files'))).toBe(false);
    const database = readFileSync(join(archive.folder, 'versions.sqlite'), 'latin1');
    expect(database).not.toContain('lamps.example');
    // And it goes on working.
    expect((await archive.keep(look('- Keeper'), copy('<p>one'))).kind).toBe('first');
  });
});

it('explains itself, also in a folder that an older Gloren made', async () => {
  const about = join(archive.folder, 'README.md');
  writeFileSync(about, 'What it said before');
  await archive.keep(look('- Keeper', 1, { source: 'signed-in-check' }));
  expect(readFileSync(about, 'utf8')).toContain('signed-in-check');
  expect(archive.versionsOf(JOBS)).toMatchObject([{ source: 'signed-in-check' }]);
  // The same page, seen by someone else, is not a change.
  expect(await archive.keep(look('- Cook', 2, { source: 'check' }))).toMatchObject({
    kind: 'first',
  });
});

describe('watching', () => {
  it('remembers how the checks went', () => {
    archive.watch(JOBS, 'Careers', 24, true);
    archive.recordCheck(JOBS, 1000, 'refused');
    archive.recordCheck(JOBS, 2000, 'refused');
    expect(archive.getWatches()).toMatchObject([
      { address: JOBS, checkedAt: 2000, changedAt: null, problem: 'refused', failures: 2 },
    ]);
    archive.recordCheck(JOBS, 3000, 'changed');
    archive.recordCheck(JOBS, 4000, 'same');
    // Another rhythm does not start it all over.
    archive.watch(JOBS, 'Careers', 1, false);
    expect(archive.getWatches(JOBS)).toMatchObject([
      { every: 1, notify: false, checkedAt: 4000, changedAt: 3000, problem: null, failures: 0 },
    ]);
  });

  it('knows what is new since the person was there', () => {
    archive.watch(JOBS, 'Careers', 24, true);
    archive.recordCheck(JOBS, 1000, 'same');
    expect(archive.unseenChange(JOBS)).toBeNull();
    expect(archive.markSeen(JOBS, 1500)).toBe(false);
    archive.recordCheck(JOBS, 2000, 'changed');
    archive.recordCheck(JOBS, 3000, 'same');
    expect(archive.unseenChange(JOBS)).toBe(2000);
    expect(archive.markSeen(JOBS, 4000)).toBe(true);
    expect(archive.unseenChange(JOBS)).toBeNull();
    archive.recordCheck(JOBS, 5000, 'changed');
    expect(archive.unseenChange(JOBS)).toBe(5000);
    expect(archive.unseenChange('https://lamps.example/other')).toBeNull();
  });

  it('does not call new what changed before Gloren noted that', async () => {
    archive.watch(JOBS, 'Careers', 24, true);
    archive.recordCheck(JOBS, 1000, 'changed');
    await archive.close();
    const db = new DatabaseSync(join(archive.folder, 'versions.sqlite'));
    db.exec('ALTER TABLE watches DROP COLUMN seen_at; PRAGMA user_version = 3;');
    db.close();
    archive = new PageArchive(archive.folder, ROOMY);
    expect(archive.unseenChange(JOBS)).toBeNull();
    archive.recordCheck(JOBS, 2000, 'changed');
    expect(archive.unseenChange(JOBS)).toBe(2000);
  });

  it('ends without deleting versions', async () => {
    await archive.keep(look('- Keeper'));
    archive.watch(JOBS, 'Careers', 24, true);
    archive.stopWatching(JOBS);
    expect(archive.getWatches()).toEqual([]);
    expect(archive.versionsOf(JOBS)).toHaveLength(1);
  });
});

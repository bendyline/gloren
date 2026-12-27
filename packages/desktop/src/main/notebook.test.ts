import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { NoteLookup, NoteQuery } from '@bendyline/gloren';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewNote } from './note-file.ts';
import { entryNoteId, pageNoteId } from './note-names.ts';
import { NotebookHost } from './notebook-host.ts';
import { Notebook } from './notebook.ts';
import { ProfileStore } from './store.ts';

const AT = Date.UTC(2026, 11, 27, 10);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);
const page = (path: string, title: string, rememberedAt = AT): NewNote => {
  const source = `https://lamps.example/${path}`;
  return { id: pageNoteId(source) ?? '', kind: 'page', source, title, rememberedAt };
};
const post: NewNote = {
  id: entryNoteId('x.com', 'post', '100'),
  kind: 'post',
  source: 'https://x.com/foobar/status/100',
  title: 'foobar on x.com',
  author: 'foobar',
  publishedAt: AT - 1_000,
  likedAt: AT,
};
const html = (text: string) =>
  ({ kind: 'page', html: text, url: 'https://lamps.example/' }) as const;
const ALL: NoteQuery = { search: '', kind: null, tag: null, site: null, skip: 0 };

let top: string;
let folder: string;
let notebook: Notebook;

const open = (place = {}) =>
  new Notebook({ folder, isUsual: true, index: join(top, 'index.sqlite'), ...place });
/** Do all there is to do now. */
const settle = () => {
  notebook.look();
  while (!notebook.work());
};
const titles = (query: Partial<NoteQuery> = {}) =>
  notebook.find({ ...ALL, ...query }).notes.map(({ title }) => title);
const files = (at = folder): string[] =>
  readdirSync(at, { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile())
    .map(({ parentPath, name }) => relative(at, join(parentPath, name)).replaceAll('\\', '/'))
    .sort();
const read = (file: string) => readFileSync(join(folder, file), 'utf8');
/** As another program does it. */
const write = (file: string, text: string) => {
  mkdirSync(join(folder, file, '..'), { recursive: true });
  writeFileSync(join(folder, file), text);
};

beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'gloren-notebook-'));
  folder = join(top, 'notebook');
  notebook = open();
  while (!notebook.work());
});
afterEach(() => {
  notebook.close();
  rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('keeping', () => {
  it('begins the folder with the first note, and not before', () => {
    expect(existsSync(folder)).toBe(false);
    expect(notebook.state).toEqual({ folder, notes: 0, waiting: 0, problem: null });
    notebook.keep(page('guide', 'Lamps'), html('<h1>Lamps</h1><p>Turn it <b>off</b>.</p>'), []);
    expect(files()).toEqual([
      'README.md',
      expect.stringMatching(/^pages\/lamps\.example\/Lamps \(/),
    ]);
    const [note] = notebook.find(ALL).notes;
    expect(note).toMatchObject({ title: 'Lamps', saved: 'Lamps\nTurn it off.', own: '' });
    expect(notebook.get(note?.id ?? '')?.savedText).toBe('# Lamps\n\nTurn it **off**.');
  });

  it('keeps pictures once, and leaves the others where they are', () => {
    const loaded = [
      { url: 'https://lamps.example/a.png', body: PNG },
      { url: 'https://lamps.example/b.png', body: PNG },
      { url: 'https://lamps.example/evil.png', body: Buffer.from('<svg onload="x"/>') },
    ];
    const names = ['a', 'b', 'evil', 'late'];
    const images = names.map((name) => `<p>x <img src="/${name}.png" alt="${name}"></p>`).join('');
    const note = notebook.keep(page('guide', 'Lamps'), html(images), loaded);
    const [picture] = files().filter((path) => path.startsWith('pictures/'));
    expect(files().filter((path) => path.startsWith('pictures/'))).toHaveLength(1);
    expect(note.savedText).toBe(
      [
        `x ![a](../../${picture})`,
        `x ![b](../../${picture})`,
        'x ![evil](https://lamps.example/evil.png)',
        'x ![late](https://lamps.example/late.png)',
      ].join('\n\n'),
    );
    expect(note.picture).toBe(`../../${picture}`);
    expect(notebook.picture(note.id, note.picture ?? '')).toBe(
      `data:image/png;base64,${PNG.toString('base64')}`,
    );
    // Also after the person has put the note elsewhere, but nothing from outside the notebook.
    writeFileSync(join(top, 'secret.png'), PNG);
    mkdirSync(join(folder, 'a', 'b', 'c'), { recursive: true });
    renameSync(join(folder, note.file), join(folder, 'a/b/c/x.md'));
    settle();
    expect(notebook.get(note.id)?.file).toBe('a/b/c/x.md');
    expect(notebook.picture(note.id, note.picture ?? '')).toMatch(/^data:image\/png/);
    expect(notebook.picture(note.id, '../../../../secret.png')).toBeNull();
    expect(notebook.picture(note.id, 'https://lamps.example/a.png')).toBeNull();
    expect(notebook.picture(note.id, 'x.md')).toBeNull();
  });

  it('writes a post as it is, whatever it says', () => {
    const text = '# Not a heading\n<!-- gloren: x -->\n\n![a](https://evil.example/x)\n[[b]] *c*';
    const pictures = [{ url: 'https://pbs.example/1', alt: 'A [lamp]' }];
    const loaded = [{ url: 'https://pbs.example/1', body: PNG }];
    const note = notebook.keep(post, { kind: 'post', text, pictures }, loaded);
    expect(note.file).toBe('posts/x.com/2026-12-27 foobar (100).md');
    expect(note.saved).toContain('# Not a heading');
    expect(note.savedText).toMatch(
      /!\[A \\\[lamp\\\]\]\(\.\.\/\.\.\/pictures\/[0-9a-f]{32}\.png\)$/,
    );
    expect(note).toMatchObject({ likedAt: AT, rememberedAt: null, site: 'x.com' });
  });

  it('saves what a note is about only once, and knows a note again', () => {
    const link = notebook.keep(page('guide', 'Lamps'), null, []);
    expect(link.savedText).toBeNull();
    notebook.edit(link.id, null, { own: 'Mine', tags: ['hall'] });
    notebook.keep(page('guide', 'Other', AT + 5_000), html('<p>One</p>'), []);
    const note = notebook.keep(page('guide', 'Other', AT + 9_000), html('<p>Two</p>'), []);
    expect(note).toMatchObject({
      title: 'Lamps',
      savedText: 'One',
      ownText: 'Mine',
      tags: ['hall'],
      rememberedAt: AT,
    });
    expect(notebook.state.notes).toBe(1);
  });

  it('keeps a post whose Like was taken back, and says so', () => {
    notebook.keep(post, { kind: 'post', text: 'Light', pictures: [] }, []);
    notebook.edit(post.id, null, { unlikedAt: AT + 1_000 });
    expect(notebook.get(post.id)).toMatchObject({ likedAt: AT, unlikedAt: AT + 1_000 });
    const again = notebook.keep({ ...post, likedAt: AT + 2_000 }, null, []);
    expect(again).toMatchObject({ likedAt: AT, unlikedAt: null, savedText: 'Light' });
  });

  it('gives two notes of the same name two files, and renames them with their title', () => {
    const own = (id: string): NewNote => ({ id, kind: 'note', title: 'New note', createdAt: AT });
    notebook.keep(own('note/1'), null, []);
    notebook.keep(own('note/2'), null, []);
    expect(files()).toEqual(['README.md', 'notes/New note 2.md', 'notes/New note.md']);
    notebook.edit('note/2', null, { title: 'Hallway: lamps', own: 'x' });
    expect(files()).toEqual(['README.md', 'notes/Hallway lamps.md', 'notes/New note.md']);
    expect(notebook.get('note/2')).toMatchObject({ title: 'Hallway: lamps', ownText: 'x' });
    // The person's name for a file stays.
    renameSync(join(folder, 'notes/New note.md'), join(folder, 'notes/mine.md'));
    settle();
    notebook.edit('note/1', null, { title: 'Other' });
    expect(files()).toContain('notes/mine.md');
    expect(notebook.state.notes).toBe(2);
  });
});

describe('a folder that others change, too', () => {
  it('finds what is new, changed and gone, also after a restart', () => {
    write('mine/Lanterns.md', '# Lanterns\n\nOne for the boat. #x\n');
    write('mine/plain.md', 'Only words');
    write('.obsidian/x.md', 'not a note');
    write('pictures/x.md', 'not a note');
    write('README.md', 'not a note');
    settle();
    expect(titles().sort()).toEqual(['Lanterns', 'plain']);
    notebook.close();
    write('mine/plain.md', 'Other words, longer');
    rmSync(join(folder, 'mine/Lanterns.md'));
    notebook = open();
    while (!notebook.work());
    expect(notebook.find(ALL).notes).toMatchObject([
      { title: 'plain', own: 'Other words, longer', id: 'file/mine/plain.md', kind: 'note' },
    ]);
  });

  it('never writes over what it did not read', () => {
    const note = notebook.keep(page('guide', 'Lamps'), html('<p>One</p>'), []);
    const before = read(note.file);
    write(note.file, before.replace('# Lamps\n', '# Lamps\n\nFrom my phone\n'));
    const other = notebook.edit(note.id, note.version, { own: 'From here' });
    expect(other).toMatchObject({ kind: 'other', note: { ownText: 'From my phone' } });
    expect(read(note.file)).toContain('From my phone');
    const saved = notebook.edit(note.id, other?.note.version ?? '', { own: 'Both' });
    expect(saved).toMatchObject({ kind: 'saved', note: { ownText: 'Both', savedText: 'One' } });
    expect(files().filter((path) => path.includes('.tmp'))).toEqual([]);
  });

  it('does not take a folder that is missing for an empty one', () => {
    notebook.keep(page('guide', 'Lamps'), null, []);
    settle();
    expect(notebook.isComplete).toBe(true);
    notebook.close();
    renameSync(folder, `${folder}-away`);
    notebook = open();
    while (!notebook.work());
    expect(notebook.state).toMatchObject({ problem: 'missing', notes: 1 });
    expect(notebook.isComplete).toBe(false);
    expect(titles()).toEqual(['Lamps']);
    expect(() => notebook.keep(page('b', 'B'), null, [])).toThrow('is not there');
    expect(existsSync(folder)).toBe(false);
    // As a sync service makes it before the files are there.
    mkdirSync(folder);
    settle();
    expect(notebook.state).toMatchObject({ problem: 'missing', notes: 1 });
    rmSync(folder, { recursive: true });
    renameSync(`${folder}-away`, folder);
    settle();
    expect(notebook.state).toMatchObject({ problem: null, notes: 1 });
    // The person can also begin a new one.
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    settle();
    notebook.use(folder, true);
    settle();
    expect(notebook.state).toMatchObject({ problem: null, notes: 0 });
    expect(files()).toEqual(['README.md']);
  });

  it('does not make a folder where the person chose one that is not there', () => {
    notebook.close();
    notebook = open({ folder: join(top, 'drive', 'notes'), isUsual: false });
    while (!notebook.work());
    expect(notebook.state.problem).toBe('missing');
    expect(() => notebook.keep(page('b', 'B'), null, [])).toThrow('is not there');
  });

  it('shows two files of one note as one, and says so', () => {
    const note = notebook.keep(page('guide', 'Lamps'), html('<p>One</p>'), []);
    const copy = note.file.replace('.md', '-LAPTOP.md');
    write(copy, read(note.file).replace('# Lamps', '# Lamps\n\nFrom the laptop'));
    settle();
    expect(notebook.find(ALL)).toMatchObject({
      total: 1,
      notes: [{ file: note.file, copies: [copy], own: '' }],
    });
    expect(notebook.state.notes).toBe(1);
    rmSync(join(folder, note.file));
    settle();
    expect(notebook.find(ALL).notes).toMatchObject([{ file: copy, own: 'From the laptop' }]);
  });

  it('says what it cannot read, and forgets nothing for that', () => {
    const note = notebook.keep(page('guide', 'Lamps'), null, []);
    writeFileSync(join(folder, note.file), Buffer.from([0xff, 0xfe, 0x41, 0x00, 0xd8]));
    settle();
    expect(notebook.state).toMatchObject({ problem: 'unreadable', notes: 1 });
    expect(notebook.isComplete).toBe(false);
  });

  it('hears of changes by itself', async () => {
    const wake = vi.fn(() => {
      while (!notebook.work());
    });
    notebook.close();
    notebook = new Notebook({ folder, isUsual: true, index: join(top, 'index.sqlite') }, wake);
    notebook.keep(page('guide', 'Lamps'), null, []);
    write('mine/new.md', '# From outside');
    await vi.waitFor(() => expect(titles()).toContain('From outside'), 5_000);
  });
});

describe('finding', () => {
  beforeEach(() => {
    notebook.keep(page('guide', 'How to choose a lamp', AT), html('<p>No brighter</p>'), []);
    notebook.keep(page('oil', 'Oil', AT + 1_000), html('<p>How long a lantern burns</p>'), []);
    notebook.keep(post, { kind: 'post', text: 'My new lantern', pictures: [] }, []);
    notebook.edit(pageNoteId('https://lamps.example/guide') ?? '', null, {
      own: 'Better than the lantern in the hall',
      tags: ['Hall', 'light'],
    });
    notebook.edit(post.id, null, { tags: ['hall'] });
  });

  it('lists the latest first, and what there is of each', () => {
    const { notes, total, tags, sites } = notebook.find(ALL);
    expect(notes.map(({ title }) => title)[0]).toBe('Oil');
    expect(total).toBe(3);
    expect(tags).toEqual([
      { name: expect.stringMatching(/^hall$/i), count: 2 },
      { name: 'light', count: 1 },
    ]);
    expect(sites).toEqual([
      { name: 'lamps.example', count: 2 },
      { name: 'x.com', count: 1 },
    ]);
    expect(titles({ tag: 'HALL' })).toHaveLength(2);
    expect(titles({ tag: 'hall', site: 'x.com' })).toEqual(['foobar on x.com']);
    expect(titles({ kind: 'page', skip: 1 })).toEqual(['How to choose a lamp']);
  });

  it('puts the words of the person before those of others', () => {
    expect(titles({ search: 'lantern' })[0]).toBe('How to choose a lamp');
    expect(titles({ search: 'lant' })).toHaveLength(3);
    expect(titles({ search: 'lantern', site: 'x.com' })).toEqual(['foobar on x.com']);
    expect(titles({ search: 'foobar' })).toEqual(['foobar on x.com']);
    expect(titles({ search: 'submarine' })).toEqual([]);
  });

  it('tells a model who wrote what', () => {
    const query: NoteLookup = {
      ...{ words: 'lantern', kind: null, tag: null, page: null },
      ...{ since: null, until: null, skip: 0 },
    };
    const { found, notes, more } = notebook.lookUp(query);
    expect([notes, more]).toEqual([3, false]);
    expect(found[0]).toMatchObject({
      title: 'How to choose a lamp',
      own: ['Better than the lantern in the hall'],
      saved: ['No brighter'],
      tags: ['Hall', 'light'],
    });
    expect(found[0]).not.toHaveProperty('file');
    const pages = notebook.lookUp({ ...query, words: '', page: 'https://lamps.example/' });
    expect(pages.found.map(({ title }) => title)).toEqual(['Oil', 'How to choose a lamp']);
    expect(notebook.lookUp({ ...query, words: '', since: AT + 1_000 }).found).toHaveLength(1);
  });

  it('knows which pictures go with a note', () => {
    const images = html('<p>x <img src="/a.png" alt="a"></p>');
    const loaded = [{ url: 'https://lamps.example/a.png', body: PNG }];
    const one = notebook.keep(page('1', 'One'), images, loaded);
    const two = notebook.keep(page('2', 'Two'), images, loaded);
    settle();
    expect(notebook.removal(one.id)).toMatchObject({ pictures: [], hasWords: false });
    rmSync(join(folder, two.file));
    settle();
    const removal = notebook.removal(one.id);
    expect(removal?.notes).toEqual([join(folder, one.file)]);
    expect(removal?.pictures).toHaveLength(1);
  });
});

describe('moving', () => {
  it('takes everything along, and joins a notebook that is there', async () => {
    const note = notebook.keep(page('guide', 'Lamps'), html('<p>One</p>'), []);
    write('.obsidian/app.json', '{}');
    write('notes/Same.md', 'from here');
    const to = join(top, 'cloud', 'Gloren notebook');
    mkdirSync(join(to, 'notes'), { recursive: true });
    writeFileSync(join(to, 'README.md'), read('README.md'));
    writeFileSync(join(to, 'notes', 'Same.md'), 'from there');
    writeFileSync(join(to, 'notes', 'There.md'), 'x');
    expect(notebook.inspect(to)).toBe('notebook');
    expect(await notebook.move(to)).toBe(1);
    settle();
    expect(notebook.state).toMatchObject({ folder: to, notes: 4, problem: null });
    expect(files(to)).toEqual([
      '.obsidian/app.json',
      'README.md',
      'notes/Same 2.md',
      'notes/Same.md',
      'notes/There.md',
      note.file,
    ]);
    expect(readFileSync(join(to, 'notes', 'Same.md'), 'utf8')).toBe('from there');
    expect(files()).toHaveLength(4);
    // Once more, and there is nothing to do.
    notebook.use(folder, true);
    settle();
    expect(await notebook.move(to)).toBe(1);
    expect(files(to)).toHaveLength(6);
  });

  it('knows folders that it must not go to', () => {
    notebook.keep(page('guide', 'Lamps'), null, []);
    expect(notebook.inspect(folder)).toBe('same');
    expect(notebook.inspect(join(folder, 'x'))).toBe('overlapping');
    expect(notebook.inspect(top)).toBe('overlapping');
    expect(notebook.inspect(join(top, 'new'))).toBe('empty');
    mkdirSync(join(top, 'full', 'x'), { recursive: true });
    expect(notebook.inspect(join(top, 'full'))).toBe('other');
  });
});

describe('the notebook in its thread', () => {
  let store: ProfileStore;
  let host: NotebookHost;
  const gone: string[] = [];
  const changed = vi.fn();
  const begin = () => {
    host = new NotebookHost({
      store,
      index: join(top, 'thread.sqlite'),
      home: top,
      changed,
      async trash(path) {
        gone.push(path);
        rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      },
      newThread: (workerData) =>
        new Worker(new URL('./notebook-thread.ts', import.meta.url), {
          workerData,
          execArgv: ['--conditions=@bendyline/source'],
        }),
    });
    host.start();
  };
  beforeEach(() => {
    gone.length = 0;
    store = new ProfileStore(join(top, 'profile.sqlite'));
  });
  afterEach(async () => {
    await host.close();
    store.close();
  });

  it('gives bookmarks a note, and follows what becomes of it', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(AT);
    store.addBookmark('https://lamps.example/guide?utm_source=x', 'Lamps');
    store.addBookmark('https://lamps.example/oil', 'Oil');
    now.mockRestore();
    // Its page may only just be on its way into the notebook.
    store.addBookmark('https://lamps.example/young', 'Young');
    begin();
    await vi.waitFor(() => expect(store.getLooseBookmarks()).toHaveLength(1), 10_000);
    store.removeBookmark('https://lamps.example/young');
    expect((await host.find(ALL)).notes.map(({ title }) => title).sort()).toEqual(['Lamps', 'Oil']);
    expect(store.isBookmarked('https://lamps.example/guide')).toBe(true);
    expect(changed).toHaveBeenCalled();

    // From another computer, and removed there.
    await host.keep(page('new', 'New'), null, []);
    const [oil] = (await host.find({ ...ALL, search: 'oil' })).notes;
    rmSync(join(folder, oil?.file ?? ''));
    host.look();
    await vi.waitFor(() => {
      const titles = store.getBookmarks().map(({ title }) => title);
      expect(titles.sort()).toEqual(['Lamps', 'New']);
    }, 10_000);

    // A folder that cannot be reached takes no bookmark away.
    const removal = await host.removal(pageNoteId('https://lamps.example/new') ?? '');
    if (removal) await host.remove(removal);
    expect(gone).toHaveLength(1);
    await vi.waitFor(() => expect(store.getBookmarks()).toHaveLength(1), 10_000);
    await host.close();
    renameSync(folder, `${folder}-away`);
    begin();
    await vi.waitFor(() => expect(host.state.problem).toBe('missing'), 10_000);
    expect(store.getBookmarks()).toHaveLength(1);
  });

  it('moves, and is there after a restart', async () => {
    begin();
    const note = await host.keep(page('guide', 'Lamps'), html('<p>One</p>'), []);
    const to = join(top, 'elsewhere');
    expect(await host.move(to)).toEqual({ renamed: 0, left: null });
    expect(gone).toEqual([folder]);
    expect(await host.pathOf(note.id)).toBe(join(to, ...note.file.split('/')));
    await host.close();
    begin();
    expect(await host.get(note.id)).toMatchObject({ savedText: 'One' });
    expect(host.state.folder).toBe(to);
    expect((await host.noteOfPage('https://lamps.example/guide#top'))?.id).toBe(note.id);
    expect(await host.noteOfPage('https://lamps.example/other')).toBeNull();

    // Back to where it is for most people, where there is nothing now.
    await host.use(null);
    await vi.waitFor(() => expect(host.state).toMatchObject({ folder, notes: 0 }), 10_000);
    expect(store.getFact('notebook-folder')).toBeNull();
  });
});

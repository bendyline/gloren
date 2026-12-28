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
import { type Meaning, NO_MEANING } from './meaning.ts';
import { ABOUT_THIS_NOTEBOOK, type NewNote } from './note-file.ts';
import { entryNoteId, pageNoteId, personNoteId } from './note-names.ts';
import { NotebookHost } from './notebook-host.ts';
import { tellingWords } from './notebook-index.ts';
import { Notebook } from './notebook.ts';
import { ProfileStore } from './store.ts';
import type { TextModel } from './text-model.ts';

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
const ALL: NoteQuery = {
  ...{ search: '', kind: null, tag: null, site: null, person: null, folder: null, skip: 0 },
};

/** A model for tests, which knows a few subjects. What is about none of them is like nothing else. */
const SUBJECTS = [/insomnia|awake|sleep/i, /lamp|lantern/i, /tax|salary/i];
const meaningOf = (text: string): Meaning => {
  const subjects = SUBJECTS.map((subject) => (subject.test(text) ? 1 : 0));
  const length = Math.hypot(...subjects);
  return NO_MEANING.map((none, index) =>
    length === 0 ? (index === 9 ? 1 : 0) : index === 0 ? 0 : (subjects[index - 1] ?? none) / length,
  );
};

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
    expect(notebook.state).toEqual({
      ...{ folder, notes: 0, waiting: 0, problem: null, folders: [] },
    });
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
    const { notes, total, kinds, tags, sites } = notebook.find(ALL);
    expect(notes.map(({ title }) => title)[0]).toBe('Oil');
    expect(total).toBe(3);
    expect(kinds).toEqual([
      { name: 'page', count: 2 },
      { name: 'post', count: 1 },
    ]);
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
      ...{ words: 'lantern', kind: null, tag: null, author: null, page: null },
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

describe('what notes mean', () => {
  /** Read all of them, and tell which parts the model got. */
  const learn = () => {
    const inputs: string[] = [];
    for (;;) {
      const parts = notebook.unread(8);
      if (parts.length === 0) return inputs;
      inputs.push(...parts.map(({ input }) => input));
      notebook.learn(parts.map(({ hash, input }) => ({ hash, meaning: meaningOf(input) })));
    }
  };
  const found = (search: string) =>
    notebook.find({ ...ALL, search }, meaningOf(search)).notes.map(({ title }) => title);
  const note = (name: string, text: string) => write(`${name}.md`, text);

  it('adds to what has the words', () => {
    note('Insomnia', 'A book that somebody gave me.');
    note('Nights', 'Lying awake at three again.');
    note('Hall', 'The lantern there is too bright.');
    settle();
    expect(notebook.meanings.read).toBe(0);
    expect(titles({ search: 'insomnia' })).toEqual(['Insomnia']);
    learn();
    expect(notebook.meanings.read).toBe(notebook.meanings.total);
    expect(found('insomnia')).toEqual(['Insomnia', 'Nights']);
    expect(titles({ search: 'insomnia' })).toEqual(['Insomnia']);
    expect(found('submarine')).toEqual([]);
    // A filter holds for both.
    const query = { ...ALL, search: 'insomnia', kind: 'page' } as const;
    expect(notebook.find(query, meaningOf('insomnia')).notes).toEqual([]);
  });

  it('is only asked for in English, and again when a note changes', () => {
    note('Nights', 'Lying awake at three again.');
    note('Nacht', 'Wieder um drei wach, und an Schlaf ist nicht mehr zu denken. Sleep!');
    settle();
    expect(learn()).toEqual([expect.stringContaining('Lying awake')]);
    expect(found('insomnia')).toEqual(['Nights']);
    expect(found('Schlaf')).toEqual(['Nacht']);
    note('Nights', 'The lantern there is too bright.');
    settle();
    expect(learn()).toEqual([expect.stringContaining('The lantern')]);
    expect(found('insomnia')).toEqual([]);
    rmSync(join(folder, 'Nights.md'));
    settle();
    expect(notebook.meanings).toMatchObject({ total: notebook.meanings.read });
    expect(found('lamp')).toEqual([]);
  });

  it('does not take long for a folder in another language', () => {
    for (let index = 0; index < 60; index += 1) {
      note(`Nacht ${index}`, `Wieder um ${index} wach, und an Schlaf ist nicht mehr zu denken.`);
    }
    note('Aaa', 'Lying awake at three again.');
    settle();
    notebook.unread(8);
    expect(notebook.meanings.total - notebook.meanings.read).toBeLessThanOrEqual(1);
    expect(learn()).toHaveLength(1);
  });

  it('finds what fits a post that is in the notebook itself', () => {
    const said = 'My insomnia is back';
    notebook.keep(post, { ...html(`<p>${said}</p>`), kind: 'page' }, []);
    // It speaks of something else as well, so the post itself is far more similar.
    note('Nights', 'Lying awake over my tax return.');
    settle();
    learn();
    const about = { note: post.id, person: null, text: said, meaning: meaningOf(said) };
    expect(notebook.related([about]).posts[0]?.notes.map(({ title }) => title)).toEqual(['Nights']);
  });

  it('decides what fits a post, and what goes into a draft', () => {
    note('Nights', 'Lying awake at three again.');
    note('Trip', 'The ferry to the island was cancelled, and we stayed at the harbor.');
    note('Ferry harbor', 'Where to park.');
    settle();
    const from = { folders: [], notes: true };
    const POST = 'My insomnia is back since the ferry left the harbor, and it was not cancelled';
    const related = (meaning: Meaning | null) =>
      notebook
        .related([{ note: 'x', person: null, text: POST, meaning }])
        .posts[0]?.notes.map(({ title }) => title);
    const sources = (meaning: Meaning | null) =>
      notebook.sources(POST, from, meaning).map(({ title }) => title);
    // Until it is known, words have to do. For a draft, the note has to be about them.
    expect(related(meaningOf(POST))?.sort()).toEqual(['Ferry harbor', 'Trip']);
    expect(sources(null)).toEqual(['Ferry harbor']);
    learn();
    expect(related(meaningOf(POST))).toEqual(['Nights']);
    expect(sources(meaningOf(POST))).toEqual(['Nights']);
    expect(sources(null)).toEqual(['Ferry harbor']);
  });
});

describe('what fits a post', () => {
  const OTHER = 'A lighthouse keeper told me that the Fresnel lens there weighs two tons';
  const related = (text: string, more = {}) =>
    notebook.related([{ note: 'entry/x', person: null, text, ...more }]).posts[0];
  beforeEach(() => {
    notebook.keep({ id: 'note/1', kind: 'note', title: 'Lenses', rememberedAt: AT }, null, []);
    notebook.edit('note/1', null, { own: 'The Fresnel lens at our lighthouse', tags: ['harbor'] });
    notebook.keep(
      page('cook', 'Cooking'),
      html('<p>How to cook soup with two tons of salt</p>'),
      [],
    );
    settle();
  });

  it('shares words that tell something, and not only one or common ones', () => {
    expect(related(OTHER)?.notes.map(({ id }) => id)).toEqual(['note/1']);
    expect(related('This lighthouse is what they have there with them')?.notes).toEqual([]);
    expect(related('')).toEqual({ notes: [], about: '', kept: 0 });
  });

  it('is not the post itself, and says what the person has of its author', () => {
    const person = personNoteId('x.com', 'foobar');
    notebook.keep(post, { ...html(`<p>${OTHER}</p>`), kind: 'page' }, []);
    settle();
    const found = related(OTHER, { note: post.id, person });
    expect(found?.notes.map(({ id }) => id)).toEqual(['note/1']);
    expect(found?.kept).toBe(1);
  });

  it('comes with what the person files notes under', () => {
    expect(notebook.related([]).tags).toEqual(['harbor']);
  });

  it('is looked up by words, without names, links and numbers', () => {
    expect(
      tellingWords('@foobar The LENS, a lens: https://x.com/lens/12345 weighs 12345 tons'),
    ).toEqual(['lens', 'weighs', 'tons']);
  });
});

describe('people', () => {
  const FOOBAR = personNoteId('x.com', 'foobar');
  const foobar: NewNote = {
    ...{ id: FOOBAR, kind: 'person', title: 'Foo Lamps', source: 'https://x.com/foobar' },
    ...{ author: 'foobar', name: 'Foo Lamps' },
  };
  const FACE = 'https://pics.example/foobar.jpg';
  const face = { kind: 'post', text: '', pictures: [{ url: FACE, alt: 'Foo Lamps' }] } as const;
  const keepPost = (id: string, author: string, likedAt: number) => {
    const note = { ...post, id: entryNoteId('x.com', 'post', id), title: `Post ${id}`, author };
    const source = `https://x.com/${author}/status/${id}`;
    return notebook.keep(
      { ...note, source, likedAt },
      { kind: 'post', text: 'x', pictures: [] },
      [],
    );
  };
  const people = () =>
    notebook.find(ALL).people.map(({ id, name, count }) => [id.split('/').at(-1), name, count]);

  it('are found by what they wrote, also when that came before there were notes about them', () => {
    const first = keepPost('1', 'foobar', AT);
    keepPost('2', 'mara', AT + 1_000);
    keepPost('3', 'foobar', AT + 2_000);
    notebook.keep({ ...page('guide', 'Lamps'), author: 'Mara Dusk' }, null, []);
    expect(first).toMatchObject({ person: FOOBAR, face: null });
    expect(titles({ person: FOOBAR })).toEqual(['Post 3', 'Post 1']);
    expect(titles({ person: FOOBAR, search: 'nothing like it' })).toEqual([]);
    // Who wrote a page is known by their name alone.
    expect(titles({ person: 'lamps.example/person/MaraDusk' })).toEqual(['Lamps']);
    expect(people()).toEqual([
      ['foobar', 'foobar', 2],
      ['mara', 'mara', 1],
      ['MaraDusk', 'Mara Dusk', 1],
    ]);

    notebook.keep(foobar, face, [{ url: FACE, body: PNG }]);
    expect(files()).toContain('people/x.com/foobar.md');
    expect(people()[0]).toEqual(['foobar', 'Foo Lamps', 2]);
    const { person, face: picture } = notebook.get(first.id) ?? {};
    expect(person).toBe(FOOBAR);
    expect(notebook.picture(FOOBAR, picture ?? '')).toMatch(/^data:image\/png/);
  });

  it('are in no list where nobody asked for them', () => {
    keepPost('1', 'foobar', AT);
    notebook.keep(foobar, face, [{ url: FACE, body: PNG }]);
    const { notes, total, kinds, sites } = notebook.find(ALL);
    expect(notes.map(({ kind }) => kind)).toEqual(['post']);
    expect([total, kinds, sites, notebook.state.notes]).toEqual([
      ...[1, [{ name: 'post', count: 1 }], [{ name: 'x.com', count: 1 }], 1],
    ]);
    expect(titles({ site: 'x.com' })).toEqual(['Post 1']);
    expect(titles({ person: FOOBAR, search: 'foobar' })).toEqual(['Post 1']);
    // The page of somebody is not in the notebook because they are.
    expect(notebook.noteOfPage('https://x.com/foobar')).toBeNull();
    expect(titles({ search: 'lamps' })).toEqual(['Foo Lamps']);
    expect(titles({ kind: 'person' })).toEqual(['Foo Lamps']);
    notebook.edit(FOOBAR, null, { tags: ['friends'], own: 'Knows all about lanterns' });
    expect(titles({ tag: 'friends' })).toEqual(['Foo Lamps']);
  });

  it('stay as they were first seen, with what the person wrote about them', () => {
    // A page can forget a picture before it was read. The next time brings it.
    expect(notebook.keep(foobar, null, [])).toMatchObject({ savedText: null, picture: null });
    const loaded = [{ url: FACE, body: PNG }];
    const known = notebook.keep(foobar, face, loaded);
    expect(known.savedText).toMatch(/^!\[Foo Lamps\]\(\.\.\/\.\.\/pictures\/[0-9a-f]{32}\.png\)$/);
    const file = read(known.file);
    // Two computers write the same file, so it has nothing in it that only one of them knows.
    expect(file).not.toMatch(/2026/);
    notebook.keep({ ...foobar, title: 'Bar Lamps', name: 'Bar Lamps' }, face, loaded);
    expect(read(known.file)).toBe(file);
    // The person may call them what they want.
    write(known.file, file.replace('# Foo Lamps', '# Our neighbor\n\n![Map](map.png)'));
    keepPost('1', 'foobar', AT);
    settle();
    expect(people()).toEqual([['foobar', 'Our neighbor', 1]]);
    expect(notebook.get(FOOBAR)?.picture).toMatch(/^\.\.\/\.\.\/pictures\//);
  });

  it('go with the last note that is from them, unless the person wrote about them', () => {
    const [one, two] = [keepPost('1', 'foobar', AT), keepPost('2', 'foobar', AT + 1)];
    keepPost('3', 'mara', AT);
    const about = notebook.keep(foobar, face, [{ url: FACE, body: PNG }]);
    settle();
    expect(notebook.removal(one.id)?.notes).toEqual([join(folder, one.file)]);
    rmSync(join(folder, two.file));
    settle();
    const removal = notebook.removal(one.id);
    expect(removal?.notes).toEqual([join(folder, one.file), join(folder, about.file)]);
    expect(removal?.pictures).toHaveLength(1);
    expect(removal).toMatchObject({ title: 'Post 1', hasWords: false });
    expect(notebook.removal(FOOBAR)?.notes).toEqual([join(folder, about.file)]);
    notebook.edit(FOOBAR, null, { own: 'Sold me the lamp in the hall' });
    expect(notebook.removal(one.id)).toMatchObject({ pictures: [] });
    expect(notebook.removal(one.id)?.notes).toHaveLength(1);
  });

  it('are for a model what the person wrote about them, and who wrote what', () => {
    keepPost('1', 'foobar', AT);
    keepPost('2', 'mara', AT + 1_000);
    notebook.keep(foobar, face, [{ url: FACE, body: PNG }]);
    const query: NoteLookup = {
      ...{ words: '', kind: null, tag: null, author: null, page: null },
      ...{ since: null, until: null, skip: 0 },
    };
    const found = (more: Partial<NoteLookup> = {}) =>
      notebook.lookUp({ ...query, ...more }).found.map(({ title }) => title);
    expect(found()).toEqual(['Post 2', 'Post 1']);
    expect(found({ author: 'FOOBAR' })).toEqual(['Post 1']);
    notebook.edit(FOOBAR, null, { own: 'Sold me the lamp' });
    expect(found({ author: 'foobar' }).sort()).toEqual(['Foo Lamps', 'Post 1']);
    const [about] = notebook.lookUp({ ...query, words: 'sold' }).found;
    expect(about).toMatchObject({ kind: 'person', own: ['Sold me the lamp'], saved: [] });
    for (const name of ['person', 'face', 'file']) expect(about).not.toHaveProperty(name);
  });

  it('are in the text that says what the folder is, if nobody changed that', () => {
    const before = ABOUT_THIS_NOTEBOOK.replace(/^people.*\n/m, '').replace(
      / `author` is the name of whoever\nwrote it\..*\n/,
      '\n',
    );
    const readAgain = (text: string) => {
      write('README.md', text);
      keepPost('1', 'foobar', AT);
      return read('README.md');
    };
    expect(readAgain(before)).toBe(ABOUT_THIS_NOTEBOOK);
    expect(readAgain(before.replaceAll('\n', '\r\n'))).toBe(ABOUT_THIS_NOTEBOOK);
    expect(readAgain(`${before}Mine\n`)).toBe(`${before}Mine\n`);
  });
});

describe('folders from elsewhere', () => {
  const ID = '/b1';
  const BLOG = { name: 'Blog', id: ID };
  let blog: string;
  const put = (file: string, text: string) => write(join('..', 'blog', file), text);
  const inBlog = (file: string) => readFileSync(join(blog, file), 'utf8');
  const noteIn = (file: string) => notebook.get(`file/${ID}/${file}`);
  beforeEach(() => {
    blog = join(top, 'blog');
    put(
      '2024/2024-03-01-lens.md',
      '---\ntitle: "Lens care"\nid: x.com/post/100\nkind: post\nremembered: 2020-01-01\ntags: [lenses]\nlayout: post\n---\n\nVinegar cleans a Fresnel lens.\n',
    );
    put('about.txt', 'I keep the lamps of a lighthouse.');
    put('.obsidian/x.md', 'Not a note');
    put('node_modules/x/README.md', 'Not a note');
    put('cat.html', 'Not a note');
    notebook.keep(page('guide', 'Lamps'), html('<p>One</p>'), []);
    notebook.setAdded([{ ...BLOG, path: blog }]);
    settle();
  });

  it('show like folders of the notebook, and stay as they are', () => {
    const before = files(blog);
    expect(titles({ folder: ID })).toEqual(['about', 'Lens care']);
    expect(titles({ folder: `${ID}/2024` })).toEqual(['Lens care']);
    expect(titles({ folder: '/b' })).toEqual([]);
    expect(titles({ search: 'vinegar' })).toEqual(['Lens care']);
    expect(notebook.find(ALL).folders).toEqual([
      { id: ID, name: 'Blog', depth: 0, count: 2 },
      { id: `${ID}/2024`, name: '2024', depth: 1, count: 1 },
    ]);
    expect(notebook.state).toMatchObject({
      ...{ notes: 3, problem: null },
      folders: [{ ...BLOG, path: blog, notes: 2, problem: null }],
    });
    // What it says about itself in the words of Gloren makes no bookmark, and no post.
    const lens = noteIn('2024/2024-03-01-lens.md');
    expect(lens).toMatchObject({
      ...{ kind: 'note', folder: 'Blog', tags: ['lenses'], rememberedAt: null },
      savedAt: new Date(2024, 2, 1).getTime(),
    });
    expect(notebook.remembered()).toHaveLength(1);
    expect(notebook.keep(post, null, []).kind).toBe('post');
    expect(files(blog)).toEqual(before);
    expect(files().filter((file) => /lens|about/.test(file))).toEqual([]);
  });

  it('can be written in, and only what the person changes is different', () => {
    const file = '2024/2024-03-01-lens.md';
    const before = inBlog(file);
    const { id = '', version = '' } = noteIn(file) ?? {};
    notebook.edit(id, version, { own: 'Vinegar and water.' });
    expect(inBlog(file)).toBe(
      before.replace('Vinegar cleans a Fresnel lens.', 'Vinegar and water.'),
    );
    notebook.edit(id, null, { title: 'Clean: lenses' });
    expect(inBlog(file)).toContain('title: "Clean: lenses"\nid: x.com/post/100\nkind: post');
    expect(inBlog(file)).not.toContain('# Clean');
    expect(noteIn(file)?.title).toBe('Clean: lenses');
    // As another program does it, meanwhile.
    put(file, 'Other');
    expect(notebook.edit(id, version, { own: 'Mine' })?.kind).toBe('other');
    expect(inBlog(file)).toBe('Other');
  });

  it('get new notes, which are called what the person calls them', () => {
    const note = notebook.begin(`${ID}/2024`);
    expect(note).toMatchObject({ title: 'New note', file: `${ID}/2024/New note.md`, ownText: '' });
    expect(inBlog('2024/New note.md')).toBe('# New note\n');
    const named = notebook.edit(note.id, note.version, { title: 'Oil: lamps' });
    // It is still the same one for whoever has it open.
    expect(named?.note).toMatchObject({ id: note.id, file: `${ID}/2024/Oil lamps.md` });
    settle();
    expect(notebook.get(note.id)?.title).toBe('Oil: lamps');
    const other = notebook.begin(`${ID}/2024`);
    expect(other.id).not.toBe(note.id);
    // A file that has its name for longer keeps it, for something may lead there.
    notebook.edit(note.id, null, { title: 'Oil' });
    expect(files(blog)).toContain('2024/Oil lamps.md');
    expect(() => notebook.begin('/other')).toThrow('not in the notebook any more');
    expect(notebook.removal(note.id)).toEqual({
      ...{ notes: [join(blog, '2024', 'Oil lamps.md')], pictures: [], title: 'Oil' },
      ...{ hasWords: true, isElsewhere: true },
    });
  });

  it('can be gone for a while, which is no trouble for the notebook', () => {
    renameSync(blog, `${blog}-away`);
    settle();
    expect(notebook.state.problem).toBeNull();
    expect(notebook.state.folders[0]).toMatchObject({ problem: 'missing', notes: 2 });
    expect(notebook.isComplete).toBe(true);
    expect(titles({ folder: ID })).toHaveLength(2);
    expect(notebook.keep(page('new', 'New'), null, []).title).toBe('New');
    renameSync(`${blog}-away`, blog);
    settle();
    expect(notebook.state.folders[0]?.problem).toBeNull();
    expect(noteIn('about.txt')?.ownText).toContain('lighthouse');

    notebook.setAdded([]);
    expect(titles()).toEqual(expect.not.arrayContaining(['about', 'Lens care']));
    expect(notebook.state.folders).toEqual([]);
    expect(inBlog('about.txt')).toContain('lighthouse');
  });

  it('are still known after a restart, and not when they were taken out meanwhile', () => {
    notebook.close();
    notebook = open({ added: [{ ...BLOG, path: blog }] });
    expect(titles({ folder: ID })).toHaveLength(2);
    notebook.close();
    notebook = open();
    expect(titles()).toEqual(['Lamps']);
  });

  it('cannot be the notebook, or in it, or in one another', () => {
    const refused = (path: string) => () => notebook.inspectToAdd(path);
    expect(refused(folder)).toThrow('This is your notebook.');
    expect(refused(join(folder, 'pages'))).toThrow('This folder is in your notebook.');
    expect(refused(top)).toThrow('This folder is around your notebook.');
    expect(refused(blog)).toThrow('You added this folder already: “Blog”.');
    expect(refused(join(blog, '2024'))).toThrow('This folder is in “Blog”');
    expect(refused(join(top, 'nowhere'))).toThrow();
    write('../more/a.md', 'x');
    expect(notebook.inspectToAdd(join(top, 'more'))).toBe(1);
    expect(notebook.inspect(join(blog, 'notebook'))).toBe('overlapping');
  });

  it('show pictures of their own, and none from outside', () => {
    write('../secret.png', '');
    writeFileSync(join(top, 'secret.png'), PNG);
    writeFileSync(join(blog, 'cat.png'), PNG);
    const picture = (name: string) => notebook.picture(`file/${ID}/2024/2024-03-01-lens.md`, name);
    expect(picture('../cat.png')).toMatch(/^data:image\/png/);
    expect(picture('/cat.png')).toMatch(/^data:image\/png/);
    expect(picture('../../secret.png')).toBeNull();
  });

  describe('for drafts', () => {
    const found = (text: string, from = { folders: [ID], notes: false }) =>
      notebook.sources(text, from).map(({ title }) => title);
    const QUESTION = 'Does vinegar hurt a Fresnel lens, or is it good care?';

    it('are used only where the person said so', () => {
      notebook.keep({ id: 'note/1', kind: 'note', title: 'Secret lens care' }, null, []);
      notebook.edit('note/1', null, { own: 'Vinegar at home' });
      // It has the words, and is about something else.
      put('trip.md', 'We took care of a Fresnel lens, and there was vinegar.');
      settle();
      expect(found(QUESTION)).toEqual(['Lens care']);
      expect(found(QUESTION, { folders: [], notes: true })).toEqual(['Secret lens care']);
      expect(found(QUESTION, { folders: ['/other'], notes: false })).toEqual([]);
      expect(found('A vinegar sale')).toEqual([]);
      const [note] = notebook.sources(QUESTION, { folders: [ID], notes: false });
      expect(note).toMatchObject({ own: ['Vinegar cleans a Fresnel lens.'], saved: [] });
      // For a recommendation, it is a note like any other.
      const { posts } = notebook.related([{ note: 'x', person: null, text: QUESTION }]);
      expect(posts[0]?.notes.map(({ title, addedFolder }) => [title, addedFolder])).toEqual(
        expect.arrayContaining([['Lens care', ID]]),
      );
    });

    it('have nothing that others wrote', () => {
      const clip = 'Vinegar ruins any Fresnel lens, says everybody';
      put('clip.md', `---\ntitle: Clip\nsource: "https://lamps.example/a"\n---\n${clip}`);
      put('ours.md', `Mine\n\n<!-- gloren: from here on, others wrote this -->\n\n${clip}`);
      settle();
      expect(found(QUESTION)).toEqual(['Lens care']);
      // It can still be found, as what it is.
      const lookup = { kind: null, tag: null, author: null, page: null, since: null, until: null };
      const all = notebook.lookUp({ ...lookup, words: 'everybody', skip: 0 }).found;
      expect(all.map(({ own, saved }) => [own.join(), saved.length])).toEqual(
        expect.arrayContaining([
          ['', 1],
          ['Mine', 1],
        ]),
      );
      expect(noteIn('clip.md')?.ownText).toBe(clip);
    });

    it('find what a whole blog is about, though the word is in all of it', () => {
      for (let day = 10; day < 30; day += 1) {
        put(`2025-01-${day}.md`, `# Day ${day}\n\nThe lamps burned well, number${day}.`);
      }
      put('hall.md', '# Lamps for a hallway\n\nTake warm light.');
      settle();
      // It is common, but it is what this one is about.
      expect(found('Which lamps suit a hallway?')).toEqual(['Lamps for a hallway']);
      // Here it is only in passing, as anywhere.
      expect(found('Which lamps suit number12?')).toEqual([]);
    });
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
  const embed = vi.fn<TextModel['embed']>(async (texts) => texts.map(meaningOf));
  const model: TextModel = { state: 'ready', onChange: () => {}, embed };
  const begin = () => {
    host = new NotebookHost({
      store,
      index: join(top, 'thread.sqlite'),
      home: top,
      model,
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

  it('adds folders, and remembers what the person decided about them', async () => {
    begin();
    write('../a/Blog/One.md', '# Vinegar on a lens\n\nIt cleans well.');
    write('../b/blog/Two.md', 'x');
    const [first, second] = [
      await host.addFolder(join(top, 'a', 'Blog')),
      await host.addFolder(join(top, 'b', 'blog')),
    ];
    expect(host.state.folders.map(({ name, inDrafts }) => [name, inDrafts])).toEqual([
      ['Blog', false],
      ['blog 2', false],
    ]);
    await vi.waitFor(() => expect(host.state.folders[0]?.notes).toBe(1), 10_000);
    const words = 'Vinegar on a lens';
    expect(await host.sources(words)).toEqual([]);
    await host.useInDrafts(first, true);
    expect(await host.sources(words)).toHaveLength(1);
    expect([host.isInDrafts(first), host.isInDrafts(second), host.isInDrafts(null)]).toEqual([
      ...[true, false, false],
    ]);
    await host.close();
    begin();
    expect(host.state.folders.map(({ inDrafts }) => inDrafts)).toEqual([true, false]);
    expect((await host.find({ ...ALL, folder: first })).notes).toHaveLength(1);
    await host.useInDrafts(null, true);
    await host.removeFolder(first);
    expect(await host.sources(words)).toEqual([]);
    expect(host.state).toMatchObject({ notesInDrafts: true, folders: [{ id: second }] });
    expect(files(join(top, 'a'))).toEqual(['Blog/One.md']);
    expect(gone).toEqual([]);
  });

  it('finds what means the same, once the person wants a model to read their notes', async () => {
    begin();
    write('Nights.md', 'Lying awake at three again.');
    write('Hall.md', 'The lantern there is too bright.');
    host.look();
    await vi.waitFor(() => expect(host.state.notes).toBe(2), 10_000);
    const query = { ...ALL, search: 'insomnia' };
    const found = async () => (await host.find(query)).notes.map(({ title }) => title);
    expect(await found()).toEqual([]);
    expect(embed).not.toHaveBeenCalled();
    host.useMeaning(true);
    await vi.waitFor(() => expect(host.state.meaning.percent).toBe(100), 10_000);
    expect(await found()).toEqual(['Nights']);
    const lookup = { ...query, words: 'insomnia', author: null, page: null };
    const { found: forAi } = await host.lookUp({ ...lookup, since: null, until: null });
    expect(forAi.map(({ own }) => own)).toEqual([['Lying awake at three again.']]);
    const text = 'Nothing helps against my insomnia';
    const { posts } = await host.related([{ note: 'x', person: null, text }]);
    expect(posts[0]?.notes.map(({ title }) => title)).toEqual(['Nights']);
    await host.useInDrafts(null, true);
    expect((await host.sources(text)).map(({ title }) => title)).toEqual(['Nights']);
    // They take it back while the model still works on the question.
    const asked = host.sources('Is there anything against insomnia?');
    await host.useInDrafts(null, false);
    expect(await asked).toEqual([]);

    // It reads what is new, remembers what it read, and stops when it should.
    write('Later.md', 'No sleep before four.');
    host.look();
    await vi.waitFor(
      async () => expect((await found()).sort()).toEqual(['Later', 'Nights']),
      10_000,
    );
    await host.close();
    begin();
    embed.mockClear();
    await vi.waitFor(async () => expect(await found()).toHaveLength(2), 10_000);
    expect(embed.mock.calls.flatMap(([texts]) => texts)).toEqual([
      expect.stringMatching(/^Represent .*: insomnia$/),
    ]);
    host.useMeaning(false);
    expect(await found()).toEqual([]);
    expect(host.state.meaning).toEqual({ isOn: false, percent: 0, problem: null });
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

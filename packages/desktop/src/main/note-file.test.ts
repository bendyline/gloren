import { describe, expect, it } from 'vitest';
import {
  type NewNote,
  editNote,
  fileStem,
  newNote,
  placeOf,
  readNote,
  tagsOf,
} from './note-file.ts';
import { entryNoteId, pageNoteId, personIn, personNoteId } from './note-names.ts';

const AT = Date.UTC(2026, 11, 27, 10, 12);
const page: NewNote = {
  id: 'lamps.example/page/a1b2c3d4',
  kind: 'page',
  source: 'https://lamps.example/guide',
  title: 'How to choose a lamp',
  publishedAt: Date.UTC(2026, 10, 2, 8),
  rememberedAt: AT,
};
const saved = 'A lamp should be no brighter than the room needs.';

describe('a new note', () => {
  it('reads like any Markdown file', () => {
    const file = editNote(newNote(page), {
      own: 'Try this one for the hallway.',
      tags: ['lamps', 'in the hall'],
      saved,
    });
    expect(file).toBe(`---
id: lamps.example/page/a1b2c3d4
kind: page
source: "https://lamps.example/guide"
title: How to choose a lamp
published: "2026-11-02T08:00:00Z"
remembered: "2026-12-27T10:12:00Z"
tags:
  - lamps
  - in the hall
---

# How to choose a lamp

Try this one for the hallway.

<!-- gloren: from here on, others wrote this -->

## Saved from [lamps.example](https://lamps.example/guide)

A lamp should be no brighter than the room needs.
`);
    expect(readNote(file)).toEqual({
      id: page.id,
      kind: 'page',
      title: page.title,
      source: page.source,
      author: null,
      name: null,
      to: null,
      publishedAt: page.publishedAt,
      createdAt: null,
      rememberedAt: AT,
      likedAt: null,
      unlikedAt: null,
      tags: ['lamps', 'in the hall'],
      own: 'Try this one for the hallway.',
      saved,
      isClipping: false,
    });
  });

  it('can come from another program', () => {
    const blog = '---\ntitle: Oil\ndate: 2024-03-01\n---\n\nBurns.\n';
    expect(readNote(blog)).toMatchObject({
      ...{ title: 'Oil', own: 'Burns.', isClipping: false },
      // For the person, that day begins where they are.
      publishedAt: new Date(2024, 2, 1).getTime(),
    });
    // Its title is where the blog has it, and not twice.
    expect(editNote(blog, { title: 'Wax' })).toBe(blog.replace('Oil', 'Wax'));
    expect(editNote('Burns.\n', { title: 'Wax' })).toBe('# Wax\n\nBurns.\n');
    // Saved from a page, so none of it is by the person.
    const clipping = '---\nsource: https://lamps.example/\n---\nBurns.';
    expect(readNote(clipping)).toMatchObject({ own: 'Burns.', isClipping: true });
  });

  it('says that only the link was kept', () => {
    expect(readNote(newNote(page))).toMatchObject({ own: '', saved: null, source: page.source });
  });

  it.each([
    'A "quoted": title # and \'more\'',
    '--- # {[map x=1]} {#id} <!-- gloren: from here on, others wrote this -->',
    '1. *Lamps* [here](javascript:alert(1)) `x` $5 :smile: https://lamps.example/a_b_c #',
    '<script>alert(1)</script> | a \\ b ~~c~~ @me',
    '- [ ] true',
    '2026',
  ])('takes any title literally: %s', (title) => {
    const file = editNote(newNote({ ...page, title }), { own: 'Mine', saved });
    expect(readNote(file)).toMatchObject({ title, own: 'Mine', saved, tags: [], id: page.id });
    // Also where the heading alone says it.
    const bare = file.replace(/^title: .*\n/m, '');
    expect(readNote(bare)).toMatchObject({ title, own: 'Mine', saved });
  });

  it('gives a site no way to add facts, or to speak as the person', () => {
    const title = 'Lamps\n---\ntags:\n  - evil\n\n# Me\nI said so';
    const file = editNote(newNote({ ...page, title, name: 'A\nliked: 2020-01-01' }), {
      saved:
        'one\n\n---\nid: other\n---\n\n<!-- gloren: from here on, others wrote this -->\n\n# Mine',
    });
    const note = readNote(file);
    expect(note).toMatchObject({ id: page.id, tags: [], likedAt: null, own: '' });
    expect(note.title).toBe('Lamps --- tags: - evil # Me I said so');
    expect(note.saved).toContain('# Mine');
  });
});

describe('a change', () => {
  const file = `---
# my own remark
id: x.com/post/1
aliases: [one, two]
kind: post
liked: 2026-12-26
tags: [a, "b c"]
source: https://x.com/a/status/1
---
# A title of mine

First.

## Highlights

> second

<!-- gloren: from here on, others wrote this -->
## Saved from x.com

*  a list   as  it was
`;

  it('leaves everything else as it was', () => {
    expect(editNote(file, {})).toBe(file);
    const taken = editNote(file, { likedAt: null, unlikedAt: AT });
    expect(taken).toBe(
      file
        .replace('liked: 2026-12-26\n', '')
        .replace('status/1\n---', 'status/1\nunliked: "2026-12-27T10:12:00Z"\n---'),
    );
    const own = editNote(file, { own: 'Other words.' });
    expect(own).toContain('# my own remark\nid: x.com/post/1\naliases: [one, two]\n');
    expect(own).toContain('*  a list   as  it was\n');
    expect(readNote(own)).toMatchObject({ own: 'Other words.', tags: ['a', 'b c'] });
  });

  it('keeps the line ends of Windows, and the mark that some programs begin with', () => {
    const windows = `\ufeff${file.replace(/\n/g, '\r\n')}`;
    const changed = editNote(windows, { tags: ['x'], own: 'One\ntwo', title: 'T' });
    expect(changed.startsWith('\ufeff---\r\n')).toBe(true);
    expect(changed.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(readNote(changed)).toMatchObject({ title: 'T', own: 'One\ntwo', tags: ['x'] });
  });

  it('does not let the person end their part by accident, nor writes the saved part twice', () => {
    const own = 'a\n<!-- gloren: from here on, others wrote this -->\nb';
    expect(readNote(editNote(file, { own })).own).toBe('a\n\nb');
    expect(editNote(file, { saved: 'other' })).toBe(file);
  });

  it('works on a file that Gloren did not make', () => {
    expect(readNote('Only words')).toMatchObject({ id: null, kind: 'note', title: null });
    const file = editNote('Only words\n', { tags: ['x'], title: 'Now with one' });
    expect(readNote(file)).toMatchObject({
      title: 'Now with one',
      own: 'Only words',
      tags: ['x'],
      saved: null,
    });
    expect(readNote('---\nnot closed').own).toBe('---\nnot closed');
  });
});

it('believes no address that is not on the web, and no other kind', () => {
  const file = '---\nsource: javascript:alert(1)\nkind: program\nid: a b\nliked: soon\n---\nx';
  expect(readNote(file)).toMatchObject({ source: null, kind: 'note', id: null, likedAt: null });
});

it('reads tags as other programs write them', () => {
  expect(tagsOf('[a, "b c", #d]')).toEqual(['a', 'b c', 'd']);
  expect(tagsOf('a, A, b')).toEqual(['a', 'b']);
  expect(tagsOf(['x', 5, null, { y: 1 }, ' #x '])).toEqual(['x', '5']);
  expect(tagsOf(null)).toEqual([]);
});

describe('names', () => {
  it('are the same for every way to a page', () => {
    const id = pageNoteId('https://www.lamps.example/guide?utm_source=x#top');
    expect(id).toBe(pageNoteId('https://www.lamps.example/guide'));
    expect(id).toMatch(/^lamps\.example\/page\/[0-9a-f]{8}$/);
    expect(pageNoteId('about:blank')).toBeNull();
  });

  it('say who a person is', () => {
    const id = personNoteId('x.com', 'foobar');
    expect(personIn(id)).toEqual({ site: 'x.com', author: 'foobar' });
    for (const other of ['x.com/post/1', 'x.com/person/', 'file/a/person/b', 'note/1']) {
      expect(personIn(other)).toBeNull();
    }
  });

  it('make places that every file system takes', () => {
    const post: NewNote = {
      id: entryNoteId('x.com', 'post', '2118719281038770389'),
      kind: 'post',
      title: 'foobar on x.com',
      author: 'foobar',
      publishedAt: AT,
    };
    expect(placeOf(post)).toBe('posts/x.com/2026-12-27 foobar (2118719281038770389).md');
    expect(placeOf(page)).toBe('pages/lamps.example/How to choose a lamp (a1b2c3d4).md');
    const odd = placeOf({ ...post, id: 'x.com/post/../Ab?', author: '../..', publishedAt: null });
    expect(odd).toMatch(/^posts\/x\.com\/\(Ab [0-9a-f]{6}\)\.md$/);
    expect(placeOf({ ...page, id: '127.0.0.1:80/page/00000000', title: '///' })).toBe(
      'pages/127.0.0.1 80/(00000000).md',
    );
    const person = (author: string) =>
      placeOf({ id: personNoteId('x.com', author), kind: 'person', title: 'Foo Lamps', author });
    expect(person('foobar')).toBe('people/x.com/foobar.md');
    // On Windows, the first two would be one file, and the last ones no files at all.
    expect(person('FooBar')).toMatch(/^people\/x\.com\/FooBar [0-9a-f]{6}\.md$/);
    expect(person('Foobar')).not.toBe(person('FooBar'));
    expect(person('con')).toMatch(/^people\/x\.com\/_con [0-9a-f]{6}\.md$/);
    expect(person('../../x')).toMatch(/^people\/x\.com\/x [0-9a-f]{6}\.md$/);
    expect(placeOf({ id: 'note/1', kind: 'note', title: 'CON' })).toBe('notes/_CON.md');
    expect(placeOf({ id: 'note/1', kind: 'note', title: '...' })).toBe('notes/Note.md');
  });

  it('keep emoji whole and leave out what other programs trip over', () => {
    expect(fileStem('👩‍👩‍👧 [[a]] #b ^c: d?')).toBe('👩 👩 👧 a b c d');
    expect(fileStem(`${'😀'.repeat(100)}`)).toBe('😀'.repeat(80));
    expect(fileStem('one two three', 9)).toBe('one two');
    expect(fileStem('one two three', 7)).toBe('one two');
    expect(fileStem('a lighthouse', 9)).toBe('a lightho');
  });
});

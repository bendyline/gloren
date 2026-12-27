import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {} }));
const { parseClaims } = await import('./page-info.ts');

it('keeps what a page says about itself where it makes sense', () => {
  expect(
    parseClaims({
      kind: 'article',
      description: '  Two\n lines ',
      author: 'Mara',
      published: '2026-12-24T08:00:00Z',
      language: 'en-us',
      words: 1200,
      usage: 5000,
    }),
  ).toEqual({
    description: 'Two lines',
    author: 'Mara',
    publishedAt: Date.UTC(2026, 11, 24, 8),
    language: 'en-US',
    words: 1200,
    storedBytes: 5000,
  });
});

it('drops what makes none', () => {
  const nothing = {
    description: null,
    author: null,
    publishedAt: null,
    language: null,
    words: null,
    storedBytes: null,
  };
  expect(parseClaims({})).toEqual(nothing);
  expect(
    parseClaims({
      description: { toString: 'x' },
      author: 'https://social.example/mara',
      published: '3026-01-01',
      language: 'not a language',
      words: -5,
      usage: Number.NaN,
    }),
  ).toEqual(nothing);
  // The text around a video is not something to read.
  expect(parseClaims({ kind: 'video.other', words: 900 }).words).toBeNull();
  expect(parseClaims({ description: 'a'.repeat(900) }).description).toHaveLength(401);
});

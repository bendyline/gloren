import { describe, expect, it } from 'vitest';
import { changedOf } from './entries.ts';
import { PATH_PATTERN, fitsPath, takeFrom } from './paths.ts';

describe('patterns for a path', () => {
  it('fit part by part', () => {
    expect(fitsPath('/', '/')).toBe(true);
    expect(fitsPath('/', '/news')).toBe(false);
    expect(fitsPath('/*', '/lamps')).toBe(true);
    expect(fitsPath('/*', '/lamps/')).toBe(true);
    expect(fitsPath('/*', '/lamps/jobs/1')).toBe(false);
    expect(fitsPath('/lamps/**', '/lamps')).toBe(true);
    expect(fitsPath('/lamps/**', '/Lamps/jobs/1')).toBe(true);
    expect(fitsPath('/**', '/')).toBe(true);
  });

  it('take the part with a name', () => {
    expect(takeFrom('/*/status/:id', '/mara/status/12')).toBe('12');
    expect(takeFrom('/:author/status/*', '/mara%20dusk/status/12')).toBe('mara dusk');
    expect(takeFrom('/:author/status/*', '/%E0%A4%A/status/12')).toBe('%E0%A4%A');
    expect(takeFrom('/*/status/:id', '/mara/status/12/photo/1')).toBeNull();
    expect(takeFrom('/*/status/*', '/mara/status/12')).toBeNull();
  });

  it('are written in one way only', () => {
    for (const good of ['/', '/*', '/**', '/a/:id/**', '/a.b/c-d_e']) {
      expect(good).toMatch(PATH_PATTERN);
    }
    for (const bad of ['', 'a', '/**/a', '/a/', '/a?b', '/(a|b)', '/:Id', '/a*']) {
      expect(bad).not.toMatch(PATH_PATTERN);
    }
  });
});

it('says how much changed', () => {
  const counts = { kind: null, added: 0, removed: 0, changed: 0 };
  expect(changedOf({ ...counts, added: 2, removed: 1 })).toBe('2 new, 1 gone');
  expect(changedOf({ ...counts, removed: 3 })).toBe('3 gone');
  const jobs = { ...counts, kind: 'job' } as const;
  expect(changedOf({ ...jobs, added: 2, removed: 1, changed: 1 })).toBe(
    '2 new jobs, 1 gone, 1 changed',
  );
  expect(changedOf({ ...jobs, removed: 1 })).toBe('1 job gone');
  expect(changedOf({ ...jobs, changed: 2 })).toBe('2 jobs changed');
});

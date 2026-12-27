import { describe, expect, it, vi } from 'vitest';
import { INLINE_FILES, filesOf } from './mhtml.ts';
import { changesBetween, isSame, plainLine } from './page-changes.ts';
import { textIn } from './page-files.ts';

vi.mock('electron', () => ({}));
const { leadsAway, nextCheck, problemOf } = await import('./page-checks.ts');

describe('changes', () => {
  it('are the lines that came and went', () => {
    const changes = changesBetween(
      '# Jobs\n\n- [Keeper](https://a.example/1)\n- Cook, $20',
      '# Jobs\n\n- [Keeper](https://a.example/1)\n- Cook, $25\n- [Diver](https://a.example/2)',
    );
    expect(changes).toMatchObject({
      kind: null,
      added: ['- Cook, $25', '- [Diver](https://a.example/2)'],
      removed: ['- Cook, $20'],
      addedCount: 2,
      removedCount: 1,
    });
  });

  it('are none when a page only counts time, sorts anew or marks its links', () => {
    const before = '- [Keeper](https://a.example/1?session=1)\n- Posted 3 hours ago\n- Cook';
    const after = '- Cook\n- Posted 2 days ago\n- [Keeper](https://a.example/1?session=2)';
    expect(isSame(changesBetween(before, after))).toBe(true);
    // This is no time that goes by.
    expect(isSame(changesBetween('3 years of experience', '5 years of experience'))).toBe(false);
  });

  it('are cut when a page is another one, but still counted', () => {
    const many = Array.from({ length: 900 }, (_, index) => `line ${index} ${'x'.repeat(900)}`);
    const { added, addedCount } = changesBetween('', many.join('\n'));
    expect(added).toHaveLength(200);
    expect(added[0]?.length).toBeLessThan(510);
    expect(addedCount).toBe(900);
  });

  it('read as plain text', () => {
    expect(plainLine('  - [Keeper](https://a.example/1), Berlin')).toBe('Keeper, Berlin');
    expect(plainLine('> ## Jobs')).toBe('Jobs');
    expect(plainLine('[(Image: [a] b)](/x) and [c] (d)')).toBe('(Image: [a] b) and [c] (d)');
  });

  it('do not take long, whatever a page says', () => {
    const start = performance.now();
    for (const nasty of ['[', '](', '](/', '[a](/', '](http:', '1 ', '| ', '> ']) {
      changesBetween('', nasty.repeat(2_000_000 / nasty.length));
    }
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

it('finds the text of a page below its facts, whatever the text says', () => {
  expect(textIn('---\ntitle: "a"\n---\n\n---\nfoo\n---\n\nbar\n')).toBe('---\nfoo\n---\n\nbar');
  expect(textIn('no facts\n')).toBe('no facts');
});

describe('a saved page', () => {
  const saved = (style: string, frame: string) =>
    Buffer.from(
      [
        'From: <Saved by Blink>',
        'Content-Type: multipart/related;',
        '\ttype="text/html";',
        '\tboundary="----B"',
        '',
        '',
        '------B',
        'Content-Type: text/html',
        'Content-ID: <frame-TOP@mhtml.blink>',
        'Content-Transfer-Encoding: quoted-printable',
        'Content-Location: https://a.example/page',
        '',
        `<link rel=3D"stylesheet" href=3D"cid:css-${style}@mhtml.blink"><link rel=3D"preco=`,
        `nnect" href=3D"https://b.example/">caf=C3=A9<iframe src=3D"cid:frame-${frame}@mhtml.blink">`,
        '------B',
        'Content-Type: text/css',
        'Content-Transfer-Encoding: quoted-printable',
        `Content-Location: cid:css-${style}@mhtml.blink`,
        '',
        'p { margin: 1px; }',
        '------B',
        'Content-Type: image/png',
        'Content-Transfer-Encoding: base64',
        'Content-Location: https://a.example/a.png',
        '',
        'AAEC',
        'AwQ=',
        '------B',
        'Content-Type: text/html',
        `Content-ID: <frame-${frame}@mhtml.blink>`,
        'Content-Transfer-Encoding: quoted-printable',
        'Content-Location: https://a.example/frame',
        '',
        '<p>framed</p>',
        '------B--',
        '',
      ].join('\r\n'),
    );

  it('comes apart into its files', () => {
    const [page, style, picture, frame] = filesOf(saved('1-2', 'AB'));
    expect(page).toMatchObject({ url: 'https://a.example/page', type: 'text/html' });
    expect(page?.body.toString()).toBe(
      `<link rel="stylesheet" href="${style?.url}">café<iframe src="${frame?.url}">`,
    );
    expect(style?.url.startsWith(INLINE_FILES)).toBe(true);
    expect(style?.body.toString()).toBe('p { margin: 1px; }');
    expect([...(picture?.body ?? [])]).toEqual([0, 1, 2, 3, 4]);
    expect(frame?.body.toString()).toBe('<p>framed</p>');
  });

  it('gives the same files each time, though Chromium names its parts anew', () => {
    const hashes = (data: Buffer) => filesOf(data).map(({ hash }) => hash);
    expect(hashes(saved('1-2', 'AB'))).toEqual(hashes(saved('3-4', 'CD')));
  });

  it('does not take long, whatever is in it', () => {
    const head = saved('1-2', 'AB').toString('latin1').split('<link')[0];
    const start = performance.now();
    for (const nasty of ['<link ', '<link rel=3D"', 'cid:css-', '=3D', '=', '\r\n------']) {
      filesOf(Buffer.from(`${head}${nasty.repeat(5_000_000 / nasty.length)}\r\n------B--`));
    }
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it('is nothing when it is not one', () => {
    expect(filesOf(Buffer.from('hello'))).toEqual([]);
    expect(filesOf(Buffer.alloc(0))).toEqual([]);
  });
});

it('looks again when it is time, and more rarely at what fails', () => {
  const HOUR = 3_600_000;
  const hours = (every: 1 | 24 | 168, failures: number) =>
    nextCheck({ checkedAt: 0, every, failures }) / HOUR;
  expect(nextCheck({ checkedAt: null, every: 24, failures: 0 })).toBe(0);
  expect([0, 1, 3, 20].map((failures) => hours(1, failures))).toEqual([1, 2, 8, 168]);
  expect([0, 1, 5, 20].map((failures) => hours(24, failures))).toEqual([24, 24, 32, 168]);
  expect(hours(168, 20)).toBe(168);
});

describe('where a checked page may lead', () => {
  const FEED = 'https://x.example/home';

  it('is the same site, as safely as before', () => {
    expect(leadsAway(FEED, 'https://x.example/other?a=b')).toBe(false);
    expect(leadsAway(FEED, 'https://www.x.example/home')).toBe(false);
    expect(leadsAway('http://x.example/', 'https://x.example/')).toBe(false);
    for (const away of [
      'http://x.example/home',
      'https://x.example:8443/home',
      'https://x.example.evil.example/home',
      'https://accounts.x.example/login',
      'https://evil.example/https://x.example/home',
      'about:blank',
      '',
    ]) {
      expect(leadsAway(FEED, away), away).toBe(true);
    }
  });

  it('tells a page to sign in from one that moved', () => {
    expect(problemOf(FEED, FEED)).toBeNull();
    expect(problemOf(FEED, 'https://x.example/i/flow/login')).toBe('sign-in');
    expect(problemOf(FEED, 'https://accounts.example/')).toBe('sign-in');
    expect(problemOf(FEED, 'https://y.example/')).toBe('moved');
    expect(problemOf(FEED, 'https://x.example/authors/blogging')).toBeNull();
    // It was about signing in from the start.
    expect(problemOf('https://x.example/login-help', 'https://x.example/login-help/2')).toBeNull();
  });
});

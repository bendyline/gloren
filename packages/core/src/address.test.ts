import { describe, expect, it } from 'vitest';
import {
  addressParts,
  interpretAddress,
  isUnder,
  namedPage,
  originOf,
  pageAddress,
  parseInternalUrl,
} from './address.ts';

const go = (text: string) => interpretAddress(text, 'duckduckgo');

describe('interpretAddress', () => {
  it.each([
    ['wikipedia.org', 'https://wikipedia.org/', true],
    ['en.wikipedia.org/wiki/Dawn', 'https://en.wikipedia.org/wiki/Dawn', true],
    ['  example.com?q=1  ', 'https://example.com/?q=1', true],
    ['münchen.de', 'https://xn--mnchen-3ya.de/', true],
    ['example.com:8443/x', 'https://example.com:8443/x', true],
    ['http://example.com', 'http://example.com/', false],
    ['HTTPS://Example.com/A', 'https://example.com/A', false],
    // HTTPS is rare on a local network.
    ['localhost:3000/a', 'http://localhost:3000/a', false],
    ['192.168.1.1', 'http://192.168.1.1/', false],
    ['[::1]:8080', 'http://[::1]:8080/', false],
    ['view-source:https://example.com', 'view-source:https://example.com/', false],
    ['about:blank', 'about:blank', false],
  ])('opens %s', (text, url, assumedHttps) => {
    expect(go(text)).toEqual({ kind: 'web', url, assumedHttps });
  });

  it('takes a name with a port as a server', () => {
    expect(go('nas:8080')).toEqual({ kind: 'web', url: 'https://nas:8080/', assumedHttps: true });
  });

  it.each([
    'dawn',
    'what is dawn?',
    'node.js tutorial',
    'someone@example.com',
    'todo: buy milk',
    '3.14',
    'a..b',
    'and/or',
    '$& money',
  ])('searches for %s', (text) => {
    expect(go(text)).toEqual({
      kind: 'search',
      url: `https://duckduckgo.com/?q=${encodeURIComponent(text)}`,
    });
  });

  it.each([
    'C:\\Users\\me\\tax.pdf',
    'c:/secret.txt',
    '\\\\server\\share',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hi',
    'app://gloren/index.html',
  ])('neither opens nor searches for %s', (text) => {
    expect(go(text)).toEqual({ kind: 'refused', url: text });
  });

  it.each(['mailto:a@example.com', 'zoommtg://join?x=1'])('hands %s to another program', (text) => {
    expect(go(text)).toEqual({ kind: 'external', url: text });
  });

  it('opens built-in pages, and nothing for no text', () => {
    expect(go('gloren://history')).toEqual({ kind: 'internal', page: 'history' });
    expect(go('Gloren://Settings/')).toEqual({ kind: 'internal', page: 'settings' });
    expect(parseInternalUrl('gloren://unknown')).toBeNull();
    expect(go('   ')).toBeNull();
  });
});

describe('addressParts', () => {
  it('sets the host apart and leaves out the scheme', () => {
    expect(addressParts('https://en.wikipedia.org/wiki/Dawn')).toMatchObject({
      host: 'en.wikipedia.org',
      after: '/wiki/Dawn',
    });
    expect(addressParts('https://example.com/')).toMatchObject({ host: 'example.com', after: '' });
  });

  it('never makes a look-alike host readable', () => {
    // The first letter is Cyrillic.
    expect(addressParts('https://аpple.com/').host).toBe('xn--pple-43d.com');
  });

  it('decodes a path, but not the spaces that could hide its end', () => {
    expect(addressParts('https://example.com/caf%C3%A9').after).toBe('/café');
    expect(addressParts('https://example.com/a%20%20b').after).toBe('/a%20%20b');
    expect(addressParts('https://example.com/%E2%80%AEevil').after).toBe('/%E2%80%AEevil');
    expect(addressParts('https://example.com/%FF').after).toBe('/%FF');
  });
});

describe('pageAddress', () => {
  it('is the same for every way to a page', () => {
    const page = 'https://example.com/jobs?city=Seattle&team=a%20b';
    for (const same of [
      page,
      `${page}#top`,
      `${page}&utm_source=mail&fbclid=1`,
      'https://example.com/jobs?utm_campaign=x&city=Seattle&team=a%20b',
      'https://mara:dusk@example.com/jobs?city=Seattle&team=a%20b',
    ]) {
      expect(pageAddress(same)).toBe(page);
    }
    expect(pageAddress('https://example.com/?gclid=1')).toBe('https://example.com/');
    // Google adds another one to a result at every search.
    expect(pageAddress('https://example.com/?srsltid=AfmBOo')).toBe('https://example.com/');
  });

  it('is another one for what shows something else', () => {
    expect(pageAddress('https://example.com/jobs?city=Berlin')).toBe(
      'https://example.com/jobs?city=Berlin',
    );
    expect(pageAddress('https://mail.example/#/inbox')).toBe('https://mail.example/#/inbox');
    expect(pageAddress('gloren://settings')).toBeNull();
  });
});

describe('a page that someone names', () => {
  it('needs no scheme', () => {
    expect(namedPage(' example.com/jobs#top ')).toBe('https://example.com/jobs');
    expect(namedPage('http://example.com')).toBe('http://example.com/');
    expect(namedPage('localhost:3000/a')).toBe('https://localhost:3000/a');
    expect(namedPage('http://intranet/')).toBe('http://intranet/');
    expect(namedPage('the front page')).toBeNull();
    expect(namedPage('hackernews')).toBeNull();
    expect(namedPage('javascript:alert(1)')).toBeNull();
  });

  it('has the pages below it, and a site has all of its own', () => {
    const under = (address: string, name: string) => isUnder(address, namedPage(name) ?? '');
    for (const page of ['', '/', '/1', '/1/apply', '?city=Berlin', '/#/open']) {
      expect(under(`https://www.example.com/Jobs${page}`, 'example.com/jobs/')).toBe(true);
    }
    expect(under('https://example.com/jobs-2', 'example.com/jobs')).toBe(false);
    expect(under('https://example.com/', 'example.com/jobs')).toBe(false);
    expect(under('https://other.example/jobs', 'example.com/jobs')).toBe(false);
    expect(under('https://news.example.com/item', 'example.com')).toBe(true);
    expect(under('http://example.com/item', 'https://www.example.com')).toBe(true);
    expect(under('https://notexample.com/', 'example.com')).toBe(false);
  });
});

it('keeps decisions by origin', () => {
  expect(originOf('https://example.com:8443/a')).toBe('https://example.com:8443');
  expect(originOf('about:blank')).toBeNull();
});

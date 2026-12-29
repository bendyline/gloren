import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isTrustedRendererUrl } from './renderer-origin.ts';
import { CONTENT_SECURITY_POLICY, resolveRendererFile } from './renderer-protocol.ts';
import { reservedCommand } from './shortcuts.ts';
import { acceptLanguages, clientHints, userAgent } from './user-agent.ts';

it('looks like Chrome, with its own name at the end', () => {
  expect(userAgent('win32', '156.0.8078.159', '0.1.0')).toBe(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Gloren/0.1',
  );
  expect(userAgent('darwin', '156.0.1.2', '1.2.3')).toContain('Intel Mac OS X 10_15_7');
});

it('sends the client hints of its Chromium', () => {
  expect(clientHints('win32', '156.0.8078.159')).toEqual({
    'sec-ch-ua': '"Not:A-Brand";v="8", "Chromium";v="156"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
  });
  expect(clientHints('darwin', '157.0.1.2')['sec-ch-ua']).toMatch(/^"Chromium";v="157", "Not/);
});

it('lists languages as Chrome does', () => {
  expect(acceptLanguages(['en-US'])).toBe('en-US,en');
  expect(acceptLanguages(['en-US', 'en-GB', 'nl-NL', 'fr'])).toBe('en-US,en-GB,en,nl-NL,nl,fr');
  expect(acceptLanguages([])).toBe('en-US,en');
  // From `LANG=C.UTF-8`, as on servers.
  expect(acceptLanguages(['c'])).toBe('en-US,en');
  expect(acceptLanguages(['posix', 'de-DE', 'c'])).toBe('de-DE,de');
});

describe('the interface', () => {
  it('trusts only its own page', () => {
    expect(isTrustedRendererUrl('app://gloren/index.html')).toBe(true);
    for (const url of [
      'app://gloren.evil/index.html',
      'app://user@gloren/',
      'https://gloren/index.html',
      'about:blank',
      '',
    ]) {
      expect(isTrustedRendererUrl(url)).toBe(false);
    }
  });

  it('is served from its folder and nowhere else', () => {
    const root = join('/', 'app', 'renderer');
    expect(resolveRendererFile(root, 'app://gloren/index.html')?.path).toMatch(/index\.html$/);
    for (const url of [
      'app://gloren/..%2f..%2fsecret.html',
      'app://gloren/%00.html',
      'app://gloren/notes.txt',
      'app://other/index.html',
    ]) {
      expect(resolveRendererFile(root, url)).toBeNull();
    }
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe');
  });
});

describe('reservedCommand', () => {
  const none = { control: false, shift: false, alt: false, meta: false, isAutoRepeat: false };
  const press = (key: string, more: Partial<typeof none> = {}) => ({
    ...none,
    type: 'keyDown',
    key,
    ...more,
  });

  it('keeps closing and leaving out of the hands of a page', () => {
    expect(reservedCommand(press('w', { control: true }), 'win32')).toBe('close-tab');
    expect(reservedCommand(press('W', { control: true, shift: true }), 'linux')).toBe(
      'close-window',
    );
    expect(reservedCommand(press('t', { meta: true }), 'darwin')).toBe('new-tab');
    expect(reservedCommand(press('Tab', { control: true, shift: true }), 'darwin')).toBe(
      'previous-tab',
    );
  });

  it('leaves everything else to the page', () => {
    // On a Mac, Ctrl+W deletes a word.
    expect(reservedCommand(press('w', { control: true }), 'darwin')).toBeNull();
    expect(reservedCommand(press('f', { control: true }), 'win32')).toBeNull();
    // AltGr arrives as Ctrl+Alt.
    expect(reservedCommand(press('n', { control: true, alt: true }), 'win32')).toBeNull();
    const up = { ...press('w', { control: true }), type: 'keyUp' };
    expect(reservedCommand(up, 'win32')).toBeNull();
    const held = press('w', { control: true, isAutoRepeat: true });
    expect(reservedCommand(held, 'win32')).toBeNull();
  });
});

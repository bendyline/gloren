import type { SitePermission } from '@bendyline/gloren';
import { describe, expect, it } from 'vitest';
import { mayOpenExternally, permissionRule, settledAnswer } from './permissions.ts';

describe('permissionRule', () => {
  it('asks for the camera and the microphone apart', () => {
    expect(permissionRule('media', { mediaTypes: ['video', 'audio'] })).toEqual([
      'camera',
      'microphone',
    ]);
    expect(permissionRule('media', { mediaTypes: ['audio'] })).toEqual(['microphone']);
    // A check may not say which. It is only fine when both are.
    expect(permissionRule('media', { mediaType: 'unknown' })).toEqual(['camera', 'microphone']);
  });

  it('refuses what it does not know', () => {
    for (const name of ['usb', 'hid', 'serial', 'display-capture', 'unknown', 'made-up']) {
      expect(permissionRule(name, {})).toBe('refuse');
    }
    expect(permissionRule('fullscreen', {})).toBe('grant');
  });

  it('lets a page read a file that was picked, and asks before it writes', () => {
    expect(permissionRule('fileSystem', { fileAccessType: 'readable' })).toBe('grant');
    expect(permissionRule('fileSystem', { fileAccessType: 'writable' })).toEqual(['files']);
  });
});

it('settles only what the person has decided in full', () => {
  const decided = (entries: Partial<Record<SitePermission, 'allow' | 'block'>>) =>
    settledAnswer(['camera', 'microphone'], (permission) => entries[permission] ?? null);
  expect(decided({})).toBeNull();
  expect(decided({ camera: 'allow' })).toBeNull();
  expect(decided({ camera: 'allow', microphone: 'allow' })).toBe(true);
  expect(decided({ camera: 'allow', microphone: 'block' })).toBe(false);
  expect(settledAnswer([], () => 'allow')).toBe(false);
});

it('hands to another program only what is meant for one', () => {
  for (const url of ['mailto:a@b.example', 'zoommtg://join', 'tel:123']) {
    expect(mayOpenExternally(url)).toBe(true);
  }
  for (const url of [
    'file:///C:/notes.txt',
    'FILE:///notes.txt',
    'search-ms:x',
    'javascript:void 0',
    'app://gloren/index.html',
    'gloren://settings',
    'https://example.com',
    'not a url',
    `mailto:${'a'.repeat(9000)}`,
  ]) {
    expect(mayOpenExternally(url)).toBe(false);
  }
});

import { expect, it } from 'vitest';
import { unreadIn, withoutUnread } from './notice.ts';

it('finds what a site counts before its title, and no other number', () => {
  expect(unreadIn('(3) Feed | Lamps')).toBe(3);
  expect(unreadIn('(20+) Lamps')).toBe(20);
  expect(unreadIn('(1,204) Inbox')).toBe(1204);
  expect(unreadIn('(0) Feed')).toBe(0);
  for (const title of [
    'Feed',
    'The Keeper (1982)',
    '(new) Feed',
    '(3)',
    '3 ways to light a room',
  ]) {
    expect(unreadIn(title)).toBe(0);
    expect(withoutUnread(title)).toBe(title);
  }
  expect(withoutUnread('(1,204) Inbox (work)')).toBe('Inbox (work)');
});

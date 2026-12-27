import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { siteFileProblems } from '@bendyline/gloren';
import { expect, it } from 'vitest';
import { SITE_FILES } from './index.ts';

const folder = join(import.meta.dirname, 'sites');
const names = readdirSync(folder).sort();
const read = (name: string): { site: string; hosts?: string[] } =>
  JSON.parse(readFileSync(join(folder, name), 'utf8'));

it.each(names)('%s is a file that Gloren understands', (name) => {
  expect(siteFileProblems(read(name))).toEqual([]);
  expect(`${read(name).site}.json`).toBe(name);
});

it('lists every file, and each host once', () => {
  expect(SITE_FILES).toEqual(names.map(read));
  const hosts = names.map(read).flatMap(({ site, hosts = [site] }) => hosts);
  expect(new Set(hosts).size).toBe(hosts.length);
});

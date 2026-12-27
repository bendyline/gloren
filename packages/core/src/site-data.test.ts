import { describe, expect, it } from 'vitest';
import { accountRuleFor, entryRuleFor, readSiteData, siteFileProblems } from './site-data.ts';

const JOBS = {
  format: 1,
  site: 'lamps.example',
  hosts: ['jobs.lamps.example', 'lamps.example:8080'],
  entries: {
    examples: [],
    finds: [
      {
        kind: 'job',
        pages: ['/careers/**'],
        list: 'complete',
        item: 'li',
        id: { at: 'a', attribute: 'href', path: '/jobs/:id' },
        fields: { title: 'a', place: ['.place', 'span'] },
      },
      { kind: 'post', list: 'part', item: 'article', id: { attribute: 'id' }, fields: {} },
    ],
  },
};
const changed = (more: object) => ({
  ...JOBS,
  entries: { examples: [], finds: [{ ...JOBS.entries.finds[0], ...more }] },
});

describe('the data of sites', () => {
  it('has a rule by the host and the path of a page', () => {
    const sites = readSiteData([JOBS]);
    const kindAt = (url: string) => entryRuleFor(sites, url)?.kind ?? null;
    expect(kindAt('https://jobs.lamps.example/careers?city=Seattle')).toBe('job');
    expect(kindAt('https://www.jobs.lamps.example/careers/lights')).toBe('job');
    expect(kindAt('http://lamps.example:8080/careers')).toBe('job');
    // The first that fits, and this one is for all pages.
    expect(kindAt('https://jobs.lamps.example/')).toBe('post');
    expect(kindAt('https://lamps.example/careers')).toBeNull();
    expect(kindAt('https://jobs.lamps.example.evil.example/careers')).toBeNull();
    expect(kindAt('nothing')).toBeNull();
  });

  it('can say for each path what kind of list there is', () => {
    const list = { '/home': 'part', '/*': 'latest', '/*/jobs/**': 'complete' };
    const { pages: _, ...find } = JOBS.entries.finds[0] ?? {};
    const file = {
      ...JOBS,
      entries: { examples: [], finds: [{ ...find, list, fields: { title: 'a', at: 'time' } }] },
    };
    expect(siteFileProblems(file)).toEqual([]);
    const sites = readSiteData([file]);
    const listAt = (path: string) =>
      entryRuleFor(sites, `https://jobs.lamps.example${path}`)?.list ?? null;
    expect(listAt('/home')).toBe('part');
    expect(listAt('/mara')).toBe('latest');
    expect(listAt('/mara/jobs')).toBe('complete');
    expect(listAt('/mara/status/1')).toBeNull();
  });

  it('may have more than this Gloren knows, which leaves the rest alone', () => {
    const newer = changed({ fields: { title: 'a', salary: '.pay', constructor: 'b' } });
    const sites = readSiteData([
      { ...JOBS, format: 2, hosts: ['two.example'] },
      { ...changed({ kind: 'recipe' }), hosts: ['three.example'] },
      { ...changed({ kind: 'toString' }), hosts: ['four.example'] },
      'nonsense',
      newer,
    ]);
    expect(entryRuleFor(sites, 'https://two.example/careers')).toBeNull();
    expect(entryRuleFor(sites, 'https://three.example/careers')).toBeNull();
    expect(entryRuleFor(sites, 'https://four.example/careers')).toBeNull();
    const rule = entryRuleFor(sites, 'https://jobs.lamps.example/careers');
    expect(rule?.fields).toEqual({ title: ['a'] });

    // Parts of a site's data that are not there yet, or that say something else one day.
    const more = readSiteData([{ ...JOBS, prices: { currency: 'EUR' } }]);
    expect(entryRuleFor(more, 'https://jobs.lamps.example/careers')?.kind).toBe('job');
    const other = readSiteData([{ ...JOBS, entries: 'elsewhere' }]);
    expect(other.get('jobs.lamps.example')).toEqual({
      site: 'lamps.example',
      entryRules: [],
      accountRule: null,
    });
    const unclear = readSiteData([{ ...JOBS, account: { name: 'a#me', photo: 'img' } }]);
    expect(unclear.get('jobs.lamps.example')).toMatchObject({ accountRule: null });
    expect(entryRuleFor(unclear, 'https://jobs.lamps.example/careers')?.kind).toBe('job');
  });

  it('can say who is signed in, on any page of the site', () => {
    const file = { ...JOBS, account: { name: ['nav .me', { at: 'a#me', attribute: 'href' }] } };
    expect(siteFileProblems(file)).toEqual([]);
    const sites = readSiteData([file]);
    expect(accountRuleFor(sites, 'https://jobs.lamps.example/anything')).toEqual({
      site: 'lamps.example',
      name: ['nav .me', { at: 'a#me', attribute: 'href' }],
    });
    expect(accountRuleFor(sites, 'https://other.example/')).toBeNull();
    expect(accountRuleFor(readSiteData([JOBS]), 'https://jobs.lamps.example/')).toBeNull();
  });

  it('can say what an entry answers', () => {
    const answers = { id: { at: '.up', attribute: 'href', parameter: 'id' }, page: { id: 'h1' } };
    const talk = {
      kind: 'post',
      list: 'part',
      item: 'li',
      id: 'a',
      fields: { text: 'p' },
      answers,
    };
    const file = (more: object) => ({
      ...JOBS,
      entries: { examples: [], finds: [{ ...talk, ...more }] },
    });
    expect(siteFileProblems(file({}))).toEqual([]);
    const rule = entryRuleFor(readSiteData([file({})]), 'https://jobs.lamps.example/');
    expect(rule?.answers).toEqual({
      to: [],
      id: [answers.id],
      depth: null,
      joined: null,
      page: { id: ['h1'], author: [], end: null },
    });
    const said = (more: object) => siteFileProblems(file(more)).join('\n');
    expect(said({ answers: {} })).toContain('"answers" says nothing');
    expect(said({ answers: { joined: 'hr', above: 'p' } })).toContain('above');
    expect(said({ fields: { text: 'p', to: '.to' } })).toContain('goes into "answers"');
    expect(said({ kind: 'job', fields: { title: 'a' } })).toContain('a job answers nothing');
  });

  it('can say what the person did to an entry, and which pictures are a part of it', () => {
    const [find] = JOBS.entries.finds;
    const file = (more: object) => ({
      ...JOBS,
      entries: { ...JOBS.entries, finds: [{ ...find, ...more }] },
    });
    const ruleOf = (more: object) =>
      entryRuleFor(readSiteData([file(more)]), 'https://jobs.lamps.example/careers');
    expect(ruleOf({})).toMatchObject({ marks: {}, pictures: null });
    const both = { marks: { liked: '.liked' }, pictures: 'img.photo' };
    expect(siteFileProblems(file(both))).toEqual([]);
    expect(ruleOf(both)).toMatchObject(both);
    // From a newer Gloren, or a mistake.
    const newer = { marks: { liked: '.liked', saved: '.saved' } };
    expect(ruleOf(newer)?.marks).toEqual({ liked: '.liked' });
    expect(siteFileProblems(file(newer)).join('\n')).toContain('unknown mark "saved"');
  });

  it('is checked closely for whoever writes it', () => {
    expect(siteFileProblems(JOBS)).toEqual([]);
    expect(siteFileProblems({ format: 1, site: 'lamps.example' })).toEqual([]);
    const said = (file: object) => siteFileProblems(file).join('\n');
    expect(said(changed({ kind: 'recipe' }))).toContain('unknown kind "recipe"');
    expect(said(changed({ fields: { salary: 'b' } }))).toContain('a job has no "salary"');
    expect(said(changed({ list: 'part', more: 'a.next' }))).toContain('"more" is not for');
    expect(said(changed({ list: 'latest' }))).toContain('without "at"');
    expect(said(changed({ list: { '/': 'part' } }))).toContain('not in both');
    expect(said(changed({ list: 'newest' }))).toContain('entries.finds.0.list');
    expect(said(changed({ regex: '.*' }))).toContain('regex');
    expect(said({ ...JOBS, prices: {} })).toContain('prices');
    expect(said(changed({ pages: ['/a/**/b'] }))).toContain('entries.finds.0.pages.0');
    expect(said({ ...JOBS, hosts: ['www.lamps.example'] })).toContain('leave out "www."');
    const example = { url: 'https://other.example/', least: 1 };
    expect(said({ ...JOBS, entries: { ...JOBS.entries, examples: [example] } })).toContain(
      'no rule is for this page',
    );
  });
});

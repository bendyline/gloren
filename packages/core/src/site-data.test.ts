import { describe, expect, it } from 'vitest';
import { ruleForKind } from './entry-rules.ts';
import {
  accountRuleFor,
  actionsFor,
  composerAt,
  entryRuleFor,
  profileOf,
  readSiteData,
  siteFileProblems,
} from './site-data.ts';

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

describe('what a person can do with posts', () => {
  const reply = 'https://lamps.example:8080/new?to=:id&text=:text';
  const file = (actions: object, finds = JOBS.entries.finds) => ({
    ...JOBS,
    entries: { ...JOBS.entries, finds },
    actions,
  });

  it('is known by the host of a page, with what is missing', () => {
    const sites = readSiteData([file({ reply })]);
    const actions = { reply, post: null, longest: null, like: null, customs: null };
    expect(actionsFor(sites, 'https://lamps.example:8080/home')).toEqual(actions);
    expect(actionsFor(sites, 'https://other.example/')).toBeNull();
    expect(actionsFor(readSiteData([JOBS]), 'https://lamps.example:8080/')).toBeNull();
    // What this Gloren cannot read leaves the other parts alone.
    const odd = readSiteData([file({ reply: 'javascript:alert(1)' })]);
    expect(actionsFor(odd, 'https://lamps.example:8080/')).toBeNull();
    expect(entryRuleFor(odd, 'https://lamps.example:8080/')).not.toBeNull();
  });

  it('can say what a like is called there, and what is special about the site', () => {
    const customs = 'Nobody sees who gave an upvote.';
    const read = (like: object) =>
      actionsFor(readSiteData([file({ like, customs })]), 'https://lamps.example:8080/');
    const upvote = { name: 'Upvote', done: 'Upvoted' };
    expect(siteFileProblems(file({ like: { ...upvote, icon: 'arrow' }, customs }))).toEqual([]);
    expect(read({ ...upvote, icon: 'arrow' })).toMatchObject({
      ...{ customs, like: { ...upvote, icon: 'arrow' } },
    });
    expect(read(upvote)?.like?.icon).toBe('like');
    for (const wrong of ['', '<b>Up</b>', 'Up\nvote', 'Upvote this post for me']) {
      expect(read({ ...upvote, name: wrong })).toBeNull();
    }
  });

  it('has an address with the draft in it, whatever that says', () => {
    const address = composerAt(reply, 'Tom & "Ann" :id $& #1\nüß', '12');
    expect(Object.fromEntries(new URL(address).searchParams)).toEqual({
      to: '12',
      text: 'Tom & "Ann" :id $& #1\nüß',
    });
  });

  it('is on the site itself, which has to have posts', () => {
    expect(siteFileProblems(file({ reply }))).toEqual([]);
    expect(siteFileProblems(file({ reply: 'https://other.example/?t=:text&i=:id' }))).toEqual([
      'actions.reply: is not on one of the hosts',
    ]);
    expect(siteFileProblems(file({ reply }, JOBS.entries.finds.slice(0, 1)))).toEqual([
      'actions: there is no rule that finds posts',
    ]);
  });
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
      actions: null,
      entryRules: [],
      profile: null,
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
    expect(ruleOf(both)).toMatchObject({ marks: { liked: ['.liked'] }, pictures: 'img.photo' });
    const several = [{ shadow: 'button.on' }, '.liked'];
    expect(siteFileProblems(file({ marks: { liked: several } }))).toEqual([]);
    expect(ruleOf({ marks: { liked: several } })?.marks).toEqual({ liked: several });
    // From a newer Gloren, or a mistake.
    const newer = { marks: { liked: '.liked', saved: '.saved' } };
    expect(ruleOf(newer)?.marks).toEqual({ liked: ['.liked'] });
    expect(siteFileProblems(file(newer)).join('\n')).toContain('unknown mark "saved"');
  });

  it('can take a value from the id, and an element by what another field says', () => {
    const [find] = JOBS.entries.finds;
    const said = (more: object, fields: object) =>
      siteFileProblems({
        ...JOBS,
        entries: { ...JOBS.entries, finds: [{ ...find, kind: 'post', ...more, fields }] },
      }).join('\n');
    const id = { attribute: 'id', until: '-', protobuf: '2.1', prepend: 'post:' };
    const url = { from: 'id', prepend: 'https://lamps.example/' };
    const at = { from: 'id', starts: 'post:', snowflake: 0 };
    const author = { at: 'a', says: 'name', attribute: 'href', path: '/in/:name' };
    expect(said({ id }, { url, at, author, name: '.name' })).toBe('');
    expect(said({ id: url }, {})).toContain('the id cannot depend on the id');
    expect(said({ id: author }, { name: '.name' })).toContain('the id cannot depend on the id');
    // One that is not there, and one that would go round in circles.
    expect(said({ id }, { author })).toContain('"says" needs a field "name"');
    expect(said({ id }, { name: { at: 'b', says: 'name' } })).toContain('"says" needs a field');
    for (const wrong of ['', '0.1', '1.', 'a', '1.2.3.4.5.6']) {
      expect(said({ id: { ...id, protobuf: wrong } }, {})).toContain('entries.finds.0.id');
    }
  });

  it('can say what else is on a page beside its list', () => {
    const answer = {
      kind: 'answer',
      item: '.ai',
      id: { from: 'address', parameter: 'q' },
      fields: { text: { without: 'button' } },
    };
    const file = (beside: object[]) => changed({ beside });
    expect(siteFileProblems(file([answer]))).toEqual([]);
    const ruleOf = (beside: object[]) =>
      entryRuleFor(readSiteData([file(beside)]), 'https://jobs.lamps.example/careers');
    const rule = ruleOf([answer]);
    expect(rule?.kind).toBe('job');
    expect(rule?.beside).toMatchObject([
      { site: 'lamps.example', kind: 'answer', item: '.ai', id: [answer.id], beside: [] },
    ]);
    expect(ruleForKind(rule, 'job')).toBe(rule);
    expect(ruleForKind(rule, 'answer')?.fields).toEqual({ text: [{ without: 'button' }] });
    expect(ruleForKind(rule, 'post')).toBeNull();
    expect(ruleForKind(null, 'job')).toBeNull();

    // From a newer Gloren, or a mistake.
    const newer = ruleOf([
      { ...answer, kind: 'recipe' },
      { ...answer, fields: { mood: 'b' } },
    ]);
    expect(newer?.beside).toMatchObject([{ kind: 'answer', fields: {} }]);
    const said = (...beside: object[]) => siteFileProblems(file(beside)).join('\n');
    expect(said({ ...answer, kind: 'recipe' })).toContain('beside.0: unknown kind "recipe"');
    expect(said({ ...answer, fields: { mood: 'b' } })).toContain('an answer has no "mood"');
    expect(said(answer, answer)).toContain(
      'beside.1: there is a rule for the kind "answer" already',
    );
    expect(said({ ...answer, kind: 'job', fields: {} })).toContain(
      'rule for the kind "job" already',
    );
    expect(said({ ...answer, list: 'complete' })).toContain('list');
  });

  it('can say where people have their own page, and an entry the picture of who wrote it', () => {
    const page = 'https://jobs.lamps.example/user?id=:name';
    const file = (more: object, people: object = { page }) => ({
      ...JOBS,
      people,
      entries: {
        examples: [],
        finds: [{ kind: 'post', list: 'part', item: 'article', id: 'a', ...more }],
      },
    });
    const fields = { author: '.by' };
    const known = file({ fields, face: 'img.face' });
    expect(siteFileProblems(known)).toEqual([]);
    const sites = readSiteData([known]);
    expect(entryRuleFor(sites, 'https://jobs.lamps.example/')).toMatchObject({
      ...{ face: 'img.face', profile: page },
    });
    // By what the site is kept under, which does not have to be one of its hosts.
    expect(profileOf(sites, JOBS.site, 'mara')).toBe('https://jobs.lamps.example/user?id=mara');
    expect(profileOf(sites, JOBS.site, "a b&c=$'")).toMatch(/\?id=a%20b%26c%3D%24'$/);
    expect(entryRuleFor(sites, 'https://jobs.lamps.example/')?.byName).toBe(false);
    const named = readSiteData([file({ fields }, { page, byName: true })]);
    expect(entryRuleFor(named, 'https://jobs.lamps.example/')?.byName).toBe(true);
    expect(profileOf(sites, 'other.example', 'mara')).toBeNull();
    expect(profileOf(readSiteData([JOBS]), JOBS.site, 'mara')).toBeNull();

    const said = (page: string) => siteFileProblems(file({ fields }, { page })).join('\n');
    for (const wrong of [
      '/:name',
      'https://jobs.lamps.example/user',
      'javascript:alert(1)/:name',
    ]) {
      expect(said(wrong)).toContain('has to be a whole address');
      expect(profileOf(readSiteData([file({}, { page: wrong })]), JOBS.site, 'a')).toBeNull();
    }
    expect(said('https://evil.example/:name')).toContain('is not on one of the hosts');
    const nameless = siteFileProblems(file({ fields: { text: 'p' }, face: 'img' }));
    expect(nameless.join('\n')).toContain('nobody can tell whose "face" it is');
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

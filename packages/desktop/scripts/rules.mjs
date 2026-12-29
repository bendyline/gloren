// Tries the rules that find entries on the real pages they are for, as a stranger, and says what
// they find. It ends with an error when one finds less than it should, so it can run every day.
//
//   pnpm build && pnpm rules                    all rules on their examples
//   pnpm rules x.com                            only those of a site
//   pnpm rules x.com https://x.com/github       a page of your choice
//   pnpm rules ./my-site.json                   a file that you are working on
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  entryRuleFor,
  fieldType,
  profileAt,
  readSiteData,
  siteFileProblems,
} from '@bendyline/gloren';
import { SITE_FILES } from '@bendyline/gloren-site-data';
import { launch, newFolder, removeFolder } from '../e2e/launch.ts';
import { foundEntries, pickedEntry } from '../src/main/entry-rules.ts';

const SETTLE = { quiet: 2_500, longest: 20_000 };
const LONGEST_READ = 30_000;
const MOVE_MS = 1_000;
const AT_ONCE = 4;
const [wanted, ...pages] = process.argv.slice(2);
// pnpm starts this in the package, and the person may be anywhere.
const path = wanted && resolve(process.env.INIT_CWD ?? '.', wanted);
const files = path?.endsWith('.json')
  ? [JSON.parse(readFileSync(path, 'utf8'))].flat()
  : SITE_FILES.filter(({ site }) => !wanted || site === wanted);
const reader = join(import.meta.dirname, '..', 'dist', 'reader', 'reader.js');
if (files.length === 0) throw new Error(`There are no rules for ${wanted}`);
if (!existsSync(reader)) throw new Error('Run `pnpm build` first.');
const code = readFileSync(reader, 'utf8');

const problems = files.flatMap(siteFileProblems);
const sites = readSiteData(files);
const visits = pages.length
  ? pages.map((url) => ({ url, least: 1 }))
  : files.flatMap(({ entries }) => entries?.examples ?? []);

/** A page that hangs never answers. */
function soon(answer) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the page did not answer')), LONGEST_READ);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/** What the rule finds, once the page is there and stays the same for a moment. */
async function visit(url) {
  const rule = entryRuleFor(sites, url);
  if (!rule) throw new Error('no rule is for this page');
  const folder = await newFolder();
  const gloren = await launch(folder);
  try {
    await gloren.go(url);
    const { host } = new URL(url);
    const page = await gloren.page((at) => URL.canParse(at) && new URL(at).host === host);
    const read = () =>
      page.evaluate(
        `${code};glorenReader.settled(${SETTLE.quiet}, ${SETTLE.longest}).then(() => {
         const rule = ${JSON.stringify(rule)};
         const found = glorenReader.readEntries(rule);
         const ids = new Set(found.entries.map(({ id }) => id));
         const links = [...document.links].map(({ href }) => href);
         return { found, picked: rule.face ? glorenReader.pickEntries(rule, ids) : [], links };
       })`,
      );
    // Bing sends a stranger on to another address, often just while the page is read.
    const again = async () => {
      await page.waitForTimeout(MOVE_MS);
      await page.waitForLoadState();
      return read();
    };
    const { found, picked, links } = await soon(read().catch(again));
    return { rule, found, picked, links };
  } finally {
    await gloren.close();
    await removeFolder(folder);
  }
}

const short = (text) => (text.length > 70 ? `${text.slice(0, 70)}…` : text).replace(/\n/g, ' ');

function report({ url, least, answers = 0 }, { rule, found, picked, links }) {
  const { entries, items, nameless, more } = found;
  const about = [
    `${items} items`,
    nameless && `${nameless} without id`,
    more && 'there may be more elsewhere',
  ];
  const lines = [
    '',
    url,
    `  ${entries.length} × ${rule.kind}, ${about.filter(Boolean).join(', ')}`,
  ];
  // As Gloren understands it, for a time or a number that it cannot read counts for nothing.
  const understood = foundEntries(found, rule);
  const kept = understood?.entries ?? [];
  const addFields = ({ kind, fields, answers }, kept, count) => {
    for (const name of [...Object.keys(fields), ...(answers ? ['to', 'parent'] : [])]) {
      const values = kept.flatMap(({ fields }) => fields[name] ?? []);
      const isTime = fieldType(kind, name) === 'time' && values.length > 0;
      const first = isTime ? new Date(values[0]).toISOString() : String(values[0] ?? 'never found');
      const share = `${values.length}/${count}`;
      lines.push(`  ${name.padEnd(12)} ${share.padStart(7)}  ${short(first)}`);
    }
  };
  addFields(rule, kept, entries.length);
  // The page itself should lead to the same profiles as the site's data does.
  // Some sites add to each link where somebody followed it, as in `?trk=feed`.
  const leads = new Set(links.flatMap((href) => [href, href.split('?', 1)[0]]));
  const authors = rule.profile ? kept.flatMap(({ fields }) => fields.author ?? []) : [];
  const people = {
    ...(authors.length > 0 && {
      profile: authors.map((name) => profileAt(rule.profile, name)).filter((at) => leads.has(at)),
    }),
    ...(rule.face && { face: picked.flatMap((one) => pickedEntry(one, rule)?.face?.url ?? []) }),
  };
  for (const [name, values] of Object.entries(people)) {
    const share = `${values.length}/${entries.length}`;
    lines.push(`  ${name.padEnd(12)} ${share.padStart(7)}  ${short(values[0] ?? 'never found')}`);
    if (values.length === 0) problems.push(`${url}: found no ${name}`);
  }
  for (const one of rule.beside) {
    const its = understood?.beside.find(({ kind }) => kind === one.kind)?.entries ?? [];
    // No failure: a search engine decides each time whether its AI answers.
    lines.push(`  beside it: ${its.length || 'no'} × ${one.kind}`);
    if (its.length > 0) addFields(one, its, its.length);
  }
  console.log(lines.join('\n'));
  if (entries.length < least) {
    problems.push(`${url}: found ${entries.length}, and should find ${least} at least`);
  }
  const answering = kept.filter(({ fields }) => fields.to || fields.parent).length;
  if (answering < answers) {
    problems.push(`${url}: ${answering} say what they answer, and ${answers} should at least`);
  }
}

const waiting = [...visits];
const work = async () => {
  for (let one = waiting.shift(); one; one = waiting.shift()) {
    try {
      report(one, await visit(one.url));
    } catch (error) {
      problems.push(`${one.url}: ${error.message.split('\n')[0]}`);
    }
  }
};
await Promise.all(Array.from({ length: AT_ONCE }, work));
if (problems.length > 0) {
  console.error(`\n${problems.join('\n')}`);
  process.exitCode = 1;
}

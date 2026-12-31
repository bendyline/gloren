/**
 * What Gloren knows about single sites: where the entries are on their pages, who
 * the person is there, and whatever else gets a part of its own. `packages/site-data`
 * has it for all of them, and explains how to write it. It is data and never code.
 */
import { z } from 'zod';
import type { LikeName } from './advice.ts';
import {
  type EntryRule,
  EntryRulesSchema,
  type Place,
  PlacesSchema,
  entryRuleProblems,
  entryRulesOf,
  placesOf,
  profileAt,
  ruleForPath,
} from './entry-rules.ts';

/** A change that an older Gloren would read wrongly needs another number. A new part does not. */
export const SITE_DATA_FORMAT = 1;

const Host = z
  .string()
  .max(253)
  .regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/);

/** Where a page says who is signed in. */
const AccountSchema = z.strictObject({
  /** Their name as in the field `author` of an entry. It is looked for on the whole page. */
  name: PlacesSchema,
});

const isWholeAddress = (address: string): boolean => /^https?:\/\/[^\s/]+\/\S*$/.test(address);

/** What holds for everybody who has an account on the site. */
const PeopleSchema = z.strictObject({
  /** The address of somebody's own page, with `:name` for their name as in the field `author`. */
  page: z
    .string()
    .max(500)
    .refine(
      (page) => page.split(':name').length === 2 && isWholeAddress(profileAt(page, 'a')),
      'has to be a whole address, with ":name" in it once',
    ),
  /** They know each other by the field `name`. What is in `author` is only a part of an address. */
  byName: z.boolean().optional(),
});

const Composer = z
  .string()
  .max(500)
  .refine(
    (address) => address.split(':text').length === 2 && isWholeAddress(address),
    'has to be a whole address, with ":text" in it once',
  );

const Word = z
  .string()
  .max(20)
  .regex(/^\p{L}[\p{L} ]*$/u);

/**
 * What a person can do with posts on the site, for what AI recommends. Gloren never does it itself:
 * it opens the site's own form with a draft in it, at an address that the site documents.
 */
const ActionsSchema = z.strictObject({
  /** The form for a reply, with `:id` for the post and `:text` for the draft. */
  reply: Composer.refine(
    (address) => address.split(':id').length === 2,
    'has to have ":id" in it once',
  ).optional(),
  /** The form for a post of their own. */
  post: Composer.optional(),
  /** How many characters a post can have. */
  longest: z.number().int().min(1).max(100_000).optional(),
  /** What the site calls a like, before and after, if that is another word. */
  like: z
    .strictObject({
      name: Word,
      done: Word,
      /** A heart when missing. */
      icon: z.literal('arrow').optional(),
    })
    .optional(),
  /**
   * What is special about the site, for a model that recommends something there: who sees a like, what
   * people think of a reply. It becomes a part of the instructions, so it is never a text of the site.
   */
  customs: z.string().min(1).max(1_000).optional(),
});

/** The file of one site. */
export const SiteFileSchema = z.strictObject({
  format: z.literal(SITE_DATA_FORMAT),
  /** What everything about it is kept under. Never change it. */
  site: Host,
  /** Where the site is, without `www.`. The same as `site` when missing. */
  hosts: z.array(Host).min(1).max(50).optional(),
  entries: EntryRulesSchema.optional(),
  account: AccountSchema.optional(),
  people: PeopleSchema.optional(),
  actions: ActionsSchema.optional(),
});
export type SiteFile = z.infer<typeof SiteFileSchema>;

/** Each part is read on its own, so one that this Gloren cannot read leaves the others alone. */
const AnySiteFile = z.object({
  ...SiteFileSchema.shape,
  entries: z.unknown().optional(),
  account: z.unknown().optional(),
  people: z.unknown().optional(),
  actions: z.unknown().optional(),
});

/** Where a site says who is signed in. */
export interface AccountRule {
  readonly site: string;
  readonly name: readonly Place[];
}

/** What a person can do with posts on a site. */
export interface SiteActions {
  /** Addresses for `composerAt`. Null where the person has to copy a draft by hand. */
  readonly reply: string | null;
  readonly post: string | null;
  readonly longest: number | null;
  /** Null where it is a like. */
  readonly like: LikeName | null;
  /** What is special about the site, in Gloren's own words. */
  readonly customs: string | null;
}

/** The address of the form of a site, with a draft in it. */
export const composerAt = (form: string, text: string, id = ''): string =>
  form
    .replace(':id', () => encodeURIComponent(id))
    .replace(':text', () => encodeURIComponent(text));

/** What there is about one site, as far as this Gloren understands it. */
export interface KnownSite {
  readonly site: string;
  readonly entryRules: readonly EntryRule[];
  readonly accountRule: AccountRule | null;
  /** The address of somebody's own page, for `profileAt`. */
  readonly profile: string | null;
  /** Null where AI has nothing to recommend. */
  readonly actions: SiteActions | null;
}

/** All known sites, by host. */
export type SiteData = ReadonlyMap<string, KnownSite>;

function actionsIn(part: unknown): SiteActions | null {
  const { data } = ActionsSchema.safeParse(part);
  if (!data) return null;
  const { reply = null, post = null, longest = null, like, customs = null } = data;
  return {
    ...{ reply, post, longest, customs },
    like: like ? { name: like.name, done: like.done, icon: like.icon ?? 'like' } : null,
  };
}

/** A later file about the same host replaces an earlier one. */
export function readSiteData(files: readonly unknown[]): SiteData {
  const sites = new Map<string, KnownSite>();
  for (const file of files) {
    const parsed = AnySiteFile.safeParse(file);
    if (!parsed.success) continue;
    const { site, hosts = [site] } = parsed.data;
    const entries = EntryRulesSchema.safeParse(parsed.data.entries);
    const account = AccountSchema.safeParse(parsed.data.account);
    const people = PeopleSchema.safeParse(parsed.data.people).data;
    const profile = people?.page ?? null;
    const about = { profile, byName: people?.byName ?? false };
    const known = {
      site,
      entryRules: entries.success ? entryRulesOf(site, entries.data, about) : [],
      accountRule: account.success ? { site, name: placesOf(account.data.name) } : null,
      profile,
      actions: actionsIn(parsed.data.actions),
    };
    for (const host of hosts) sites.set(host, known);
  }
  return sites;
}

const siteOf = (sites: SiteData, url: string): KnownSite | null =>
  URL.canParse(url) ? (sites.get(new URL(url).host.replace(/^www\./, '')) ?? null) : null;

/** The rule that finds the entries of the page at this address, if there is one. */
export const entryRuleFor = (sites: SiteData, url: string): EntryRule | null =>
  ruleForPath(siteOf(sites, url)?.entryRules ?? [], URL.parse(url)?.pathname ?? '');

/** The rule that finds who is signed in on the site of this address, if there is one. */
export const accountRuleFor = (sites: SiteData, url: string): AccountRule | null =>
  siteOf(sites, url)?.accountRule ?? null;

/** What a person can do with posts on the site of this address. Null when nobody knows. */
export const actionsFor = (sites: SiteData, url: string): SiteActions | null =>
  siteOf(sites, url)?.actions ?? null;

/**
 * Somebody's own page, by what the site is kept under and their name as in the field `author`. Null
 * when nobody knows where the site has such pages.
 */
export function profileOf(sites: SiteData, site: string, name: string): string | null {
  const page = [...sites.values()].findLast((known) => known.site === site)?.profile;
  return page ? profileAt(page, name) : null;
}

/** What is wrong with the file of a site, for the people who write them. */
export function siteFileProblems(file: unknown): string[] {
  const parsed = SiteFileSchema.safeParse(file);
  if (!parsed.success) {
    return parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
  }
  const { site, hosts = [site], entries, people, actions } = parsed.data;
  const sites = readSiteData([file]);
  const isElsewhere = people && !siteOf(sites, profileAt(people.page, 'a'));
  return [
    ...(isElsewhere ? ['people.page: is not on one of the hosts'] : []),
    ...(['reply', 'post'] as const)
      .filter((form) => actions?.[form] && !siteOf(sites, composerAt(actions[form], 'a', 'a')))
      .map((form) => `actions.${form}: is not on one of the hosts`),
    ...(actions && !entries?.finds.some(({ kind }) => kind === 'post')
      ? ['actions: there is no rule that finds posts']
      : []),
    ...hosts.filter((host) => host.startsWith('www.')).map((host) => `${host}: leave out "www."`),
    ...(entries ? entryRuleProblems(entries) : []),
    ...(entries?.examples ?? [])
      .filter(({ url }) => !entryRuleFor(sites, url))
      .map(({ url }) => `${url}: no rule is for this page`),
  ];
}

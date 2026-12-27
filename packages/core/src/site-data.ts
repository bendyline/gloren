/**
 * What Gloren knows about single sites: where the entries are on their pages, who
 * the person is there, and whatever else gets a part of its own. `packages/site-data`
 * has it for all of them, and explains how to write it. It is data and never code.
 */
import { z } from 'zod';
import {
  type EntryRule,
  EntryRulesSchema,
  type Place,
  PlacesSchema,
  entryRuleProblems,
  entryRulesOf,
  placesOf,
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

/** The file of one site. */
export const SiteFileSchema = z.strictObject({
  format: z.literal(SITE_DATA_FORMAT),
  /** What everything about it is kept under. Never change it. */
  site: Host,
  /** Where the site is, without `www.`. The same as `site` when missing. */
  hosts: z.array(Host).min(1).max(50).optional(),
  entries: EntryRulesSchema.optional(),
  account: AccountSchema.optional(),
});
export type SiteFile = z.infer<typeof SiteFileSchema>;

/** Each part is read on its own, so one that this Gloren cannot read leaves the others alone. */
const AnySiteFile = z.object({
  ...SiteFileSchema.shape,
  entries: z.unknown().optional(),
  account: z.unknown().optional(),
});

/** Where a site says who is signed in. */
export interface AccountRule {
  readonly site: string;
  readonly name: readonly Place[];
}

/** What there is about one site, as far as this Gloren understands it. */
export interface KnownSite {
  readonly site: string;
  readonly entryRules: readonly EntryRule[];
  readonly accountRule: AccountRule | null;
}

/** All known sites, by host. */
export type SiteData = ReadonlyMap<string, KnownSite>;

/** A later file about the same host replaces an earlier one. */
export function readSiteData(files: readonly unknown[]): SiteData {
  const sites = new Map<string, KnownSite>();
  for (const file of files) {
    const parsed = AnySiteFile.safeParse(file);
    if (!parsed.success) continue;
    const { site, hosts = [site] } = parsed.data;
    const entries = EntryRulesSchema.safeParse(parsed.data.entries);
    const account = AccountSchema.safeParse(parsed.data.account);
    const known = {
      site,
      entryRules: entries.success ? entryRulesOf(site, entries.data) : [],
      accountRule: account.success ? { site, name: placesOf(account.data.name) } : null,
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

/** What is wrong with the file of a site, for the people who write them. */
export function siteFileProblems(file: unknown): string[] {
  const parsed = SiteFileSchema.safeParse(file);
  if (!parsed.success) {
    return parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
  }
  const { site, hosts = [site], entries } = parsed.data;
  const sites = readSiteData([file]);
  return [
    ...hosts.filter((host) => host.startsWith('www.')).map((host) => `${host}: leave out "www."`),
    ...(entries ? entryRuleProblems(entries) : []),
    ...(entries?.examples ?? [])
      .filter(({ url }) => !entryRuleFor(sites, url))
      .map(({ url }) => `${url}: no rule is for this page`),
  ];
}

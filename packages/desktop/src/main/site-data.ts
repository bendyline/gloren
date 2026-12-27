import { readFileSync } from 'node:fs';
import { type SiteData, readSiteData, siteFileProblems } from '@bendyline/gloren';
import { SITE_FILES } from '@bendyline/gloren-site-data';

/**
 * What came with Gloren about sites, and what is in a file that somebody works on.
 * That one holds one site or a list of them, and replaces ours for its hosts.
 */
export function loadSiteData(ownFile?: string): SiteData {
  let own: unknown[] = [];
  if (ownFile) {
    own = [JSON.parse(readFileSync(ownFile, 'utf8'))].flat();
    for (const problem of own.flatMap(siteFileProblems)) console.warn(`[sites] ${problem}`);
  }
  return readSiteData([...SITE_FILES, ...own]);
}

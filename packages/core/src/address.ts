/** What Gloren does with text typed into the address bar, and how it shows an address back. */

export const INTERNAL_PAGES = [
  'newtab',
  'history',
  'notebook',
  'collection',
  'bookmarks',
  'downloads',
  'settings',
] as const;
export type InternalPage = (typeof INTERNAL_PAGES)[number];

export const INTERNAL_TITLES: Readonly<Record<InternalPage, string>> = {
  newtab: 'New tab',
  history: 'History',
  notebook: 'Notebook',
  collection: 'Collection',
  bookmarks: 'Bookmarks',
  downloads: 'Downloads',
  settings: 'Settings',
};

export const SEARCH_ENGINES = {
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=%s' },
} as const;
export type SearchEngineId = keyof typeof SEARCH_ENGINES;

export type Destination =
  /** `assumedHttps`: the person gave no scheme, so plain HTTP may be tried if HTTPS cannot connect. */
  | { readonly kind: 'web'; readonly url: string; readonly assumedHttps: boolean }
  | { readonly kind: 'search'; readonly url: string }
  | { readonly kind: 'internal'; readonly page: InternalPage }
  /** For another program, such as `mailto:`. */
  | { readonly kind: 'external'; readonly url: string }
  /** An address Gloren does not open. It is never sent to a search engine: a path is private. */
  | { readonly kind: 'refused'; readonly url: string };

const SCHEME = /^([a-z][a-z0-9+.-]*):(.*)$/is;
const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/i;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** Schemes that run or show something inside a page, or read this computer. */
const REFUSED = new Set(['file', 'javascript', 'data', 'blob', 'app', 'chrome', 'devtools']);
/** Schemes with no `//` that are surely meant for another program. */
const EXTERNAL = new Set(['mailto', 'tel', 'sms', 'magnet', 'webcal']);

export function parseInternalUrl(value: string): InternalPage | null {
  const match = /^gloren:\/\/([a-z]+)\/?$/i.exec(value.trim());
  const page = match?.[1]?.toLowerCase();
  return INTERNAL_PAGES.find((known) => known === page) ?? null;
}

export const internalUrl = (page: InternalPage): string => `gloren://${page}`;

export function isWebUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === 'https:' || protocol === 'http:';
}

/** A host that is on this computer or its network, where HTTPS is rare. */
function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' || host.endsWith('.localhost') || IPV4.test(host) || host.startsWith('[')
  );
}

/** Whether text without a scheme looks like a host, and not like words to search for. */
function looksLikeHost(text: string): boolean {
  if (/\s/.test(text)) return false;
  const authority = text.split(/[/?#]/, 1)[0] ?? '';
  // Someone's `name@host` is an email address to search for, not a sign-in.
  if (authority.includes('@')) return false;
  if (!URL.canParse(`http://${text}`)) return false;
  const bracketed = /^\[[0-9a-f:.]+\](?::\d+)?$/i.test(authority);
  if (bracketed) return true;
  const [name = '', port] = authority.split(':');
  if (isLocalHost(name.toLowerCase())) return true;
  // `nas:8080` is a server; `todo:` is words.
  if (port !== undefined) return /^\d{1,5}$/.test(port) && /^[\p{L}\p{N}.-]+$/u.test(name);
  const labels = name.replace(/\.$/, '').split('.');
  const last = labels.at(-1) ?? '';
  return (
    labels.length > 1 &&
    labels.every((label) => /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?$/u.test(label)) &&
    (/^\p{L}{2,}$/u.test(last) || /^xn--/i.test(last))
  );
}

export function searchUrl(engine: SearchEngineId, words: string): string {
  return SEARCH_ENGINES[engine].url.replace('%s', () => encodeURIComponent(words));
}

/** Decide where typed text leads. Empty text leads nowhere. */
export function interpretAddress(typed: string, engine: SearchEngineId): Destination | null {
  const text = typed.trim();
  if (!text) return null;

  const page = parseInternalUrl(text);
  if (page) return { kind: 'internal', page };
  if (WINDOWS_PATH.test(text)) return { kind: 'refused', url: text };

  if (looksLikeHost(text)) {
    const host = new URL(`http://${text}`).hostname;
    const https = !isLocalHost(host);
    const url = new URL(`${https ? 'https' : 'http'}://${text}`).href;
    return { kind: 'web', url, assumedHttps: https };
  }

  const scheme = SCHEME.exec(text)?.[1]?.toLowerCase();
  if (scheme) {
    if (isWebUrl(text)) return { kind: 'web', url: new URL(text).href, assumedHttps: false };
    const source = /^view-source:(.*)$/is.exec(text)?.[1];
    if (source !== undefined && isWebUrl(source)) {
      return { kind: 'web', url: `view-source:${new URL(source).href}`, assumedHttps: false };
    }
    if (text === 'about:blank') return { kind: 'web', url: text, assumedHttps: false };
    if (REFUSED.has(scheme)) return { kind: 'refused', url: text };
    if (EXTERNAL.has(scheme) || /^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      return URL.canParse(text) ? { kind: 'external', url: text } : { kind: 'refused', url: text };
    }
  }
  return { kind: 'search', url: searchUrl(engine, text) };
}

/** An address in the parts the address bar draws: only the host is strong. */
export interface AddressParts {
  readonly before: string;
  readonly host: string;
  readonly after: string;
}

/**
 * Split an address for display. The scheme is left out where the security
 * label already says it. The host stays as the network sees it, so a name in
 * look-alike letters shows as `xn--…`.
 */
export function addressParts(value: string): AddressParts {
  if (!isWebUrl(value)) return { before: '', host: '', after: value };
  const url = new URL(value);
  const after = url.href.slice(url.href.indexOf(url.host) + url.host.length);
  let readable = after;
  try {
    // Spaces and control characters stay encoded: they could hide the rest of the address.
    readable = decodeURI(after).replace(/[\s\p{C}]/gu, (character) =>
      encodeURIComponent(character),
    );
  } catch {
    // Not UTF-8. Show it as it is.
  }
  return { before: '', host: url.host, after: readable === '/' ? '' : readable };
}

/** Parameters that say where a person came from, and nothing about the page. */
const TRACKING =
  /^(?:utm_\w+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|yclid|twclid|ttclid|igshid|igsh|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|_ga|_gl|srsltid|ref_src|ref_url)$/i;

/**
 * The address that the versions of a page are kept under, so that every way to
 * the same page leads to the same versions. Null for what is not on the web.
 */
export function pageAddress(value: string): string | null {
  if (!isWebUrl(value)) return null;
  const url = new URL(value);
  url.username = '';
  url.password = '';
  // Some apps name their page after the `#`. For others it is only a place in the page.
  if (!/^#[!/]/.test(url.hash)) url.hash = '';
  const query = url.search.slice(1).split('&');
  const telling = query.filter((part) => !TRACKING.test(part.split('=', 1)[0] ?? ''));
  if (telling.length < query.length) url.search = telling.join('&');
  return url.href;
}

export const isSamePage = (a: string, b: string): boolean =>
  a === b || (isWebUrl(a) && pageAddress(a) === pageAddress(b));

/** What someone names a page by, such as `example.com/jobs`. Null when it cannot be one. */
export function namedPage(name: string): string | null {
  const text = name.trim();
  if (/^https?:/i.test(text)) return pageAddress(text);
  // `news` is a word, and more likely the name of a site than its address.
  const isWord = !/^(?:localhost\b|[^/?#]*[.:])/i.test(text);
  return isWord ? null : pageAddress(`https://${text}`);
}

/**
 * Whether a page is the named one or below it. `example.com/jobs` has `/jobs/1` and `/jobs?city=Berlin`,
 * and `example.com` has the whole site with all its hosts.
 */
export function isUnder(address: string, named: string): boolean {
  if (!isWebUrl(address) || !isWebUrl(named)) return false;
  const [host, path] = placeOf(address);
  const [wantedHost, wantedPath] = placeOf(named);
  if (!wantedPath) return host === wantedHost || host.endsWith(`.${wantedHost}`);
  if (host !== wantedHost || !path.startsWith(wantedPath)) return false;
  return /^(?:$|[/?#])/.test(path.slice(wantedPath.length));
}

function placeOf(address: string): [host: string, path: string] {
  const { host, pathname, search, hash } = new URL(address);
  const path = `${pathname}${search}${hash}`.toLowerCase();
  return [host.replace(/^www\./, ''), path.replace(/\/$/, '')];
}

/** The origin a decision about a site is kept under. */
export function originOf(value: string): string | null {
  return isWebUrl(value) ? new URL(value).origin : null;
}

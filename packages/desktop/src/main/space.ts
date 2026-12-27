import { join } from 'node:path';
import {
  type Clearable,
  type Decision,
  type SiteDecision,
  type SitePermission,
  originOf,
} from '@bendyline/gloren';
import { type Session, type WebContents, app, session } from 'electron';
import { Downloads } from './downloads.ts';
import { mayOpenExternally, permissionRule, settledAnswer } from './permissions.ts';
import type { ProfileStore } from './store.ts';
import { acceptLanguages, clientHints } from './user-agent.ts';

/** Who asks the person on behalf of a page: the tab that shows it. */
export interface Asker {
  askPermission(origin: string, permission: SitePermission): Promise<boolean>;
  askExternal(origin: string | null, url: string): void;
}

const SITE_DATA = [
  'cookies',
  'localStorage',
  'indexedDB',
  'fileSystems',
  'serviceWorkers',
  'backgroundFetch',
] as const;

/** What the system itself would ask the person about, with no word from Gloren, such as a passkey. */
const NOT_UNATTENDED = [
  'publickey-credentials-get',
  'publickey-credentials-create',
  'identity-credentials-get',
  'otp-credentials',
  'payment',
]
  .map((feature) => `${feature}=()`)
  .join(', ');

/**
 * Where web pages live: a Chromium session with its own cookies, cache and site
 * data, and what the person decided about sites. Nothing of Gloren's own
 * interface is in it. There is one for the profile, on disk, and one for
 * private windows, in memory.
 */
export class Space {
  readonly session: Session;
  readonly downloads: Downloads;
  /** Null in a private space, which remembers nothing. */
  readonly store: ProfileStore | null;
  /** `host|fingerprint` of certificates the person went on past, until Gloren closes. */
  readonly #ignoredCertificates = new Set<string>();
  readonly #privateDecisions = new Map<string, SiteDecision>();
  /** What a tab's page answered last, and whether it may be stored. */
  readonly #answers = new WeakMap<WebContents, { url: string; mayStore: boolean }>();
  readonly #neverStore = new Set<string>();
  readonly #askerFor: (contents: WebContents) => Asker | null;
  readonly #unattended = new WeakSet<WebContents>();
  readonly #forgets: boolean;

  constructor(
    target: Session,
    store: ProfileStore | null,
    askerFor: (contents: WebContents) => Asker | null,
    { forgets = false } = {},
  ) {
    this.session = target;
    this.store = store;
    this.#askerFor = askerFor;
    this.#forgets = forgets;
    this.downloads = new Downloads(target, store, (contents) => this.#unattended.has(contents));
    this.#introduce();
    this.#listenToAnswers();
    this.#silenceUnattended();
    this.#guardPermissions();
  }

  /** Say to sites what a Chromium browser says. */
  #introduce(): void {
    const languages = acceptLanguages(app.getPreferredSystemLanguages());
    this.session.setUserAgent(app.userAgentFallback, languages);
    const hints = clientHints(process.platform, process.versions.chrome ?? '');
    // Chromium sends them only where nobody on the way can read them.
    const filter = { urls: ['https://*/*', 'wss://*/*'] };
    this.session.webRequest.onBeforeSendHeaders(filter, ({ requestHeaders }, callback) => {
      callback({ requestHeaders: { ...hints, ...requestHeaders } });
    });
  }

  #listenToAnswers(): void {
    const filter = { urls: ['https://*/*', 'http://*/*'], types: ['mainFrame' as const] };
    this.session.webRequest.onResponseStarted(filter, ({ url, webContents, responseHeaders }) => {
      if (!webContents) return;
      const mayStore = !Object.entries(responseHeaders ?? {}).some(
        ([name, values]) => /^cache-control$/i.test(name) && /\bno-store\b/i.test(values.join()),
      );
      this.#answers.set(webContents, { url, mayStore });
      const origin = originOf(url);
      if (origin && !mayStore) this.#neverStore.add(origin);
    });
  }

  /** Many pages ask for a passkey as they load. With nobody there, that must not reach the screen. */
  #silenceUnattended(): void {
    const filter = { urls: ['https://*/*', 'http://*/*'], types: ['mainFrame' as const] };
    this.session.webRequest.onHeadersReceived(
      filter,
      ({ webContents, responseHeaders }, callback) => {
        if (!webContents || !this.#unattended.has(webContents)) return callback({});
        // Without the site's own policy: a mistake in it would make the browser ignore this one, too.
        const others = Object.entries(responseHeaders ?? {}).filter(
          ([name]) => !/^permissions-policy$/i.test(name),
        );
        callback({
          responseHeaders: {
            ...Object.fromEntries(others),
            'Permissions-Policy': [NOT_UNATTENDED],
          },
        });
      },
    );
  }

  /**
   * Whether the page that just came may be written to disk, as its server says.
   * Banks and mail say no. A page that no server answered for, such as one from
   * a service worker, is judged by what its site said before.
   */
  mayStore(contents: WebContents, url: string): boolean {
    const answer = this.#answers.get(contents);
    if (answer && answer.url.split('#', 1)[0] === url.split('#', 1)[0]) return answer.mayStore;
    return !this.#neverStore.has(originOf(url) ?? '');
  }

  static forProfile(
    folder: string,
    store: ProfileStore,
    askerFor: (contents: WebContents) => Asker | null,
  ): Space {
    return new Space(session.fromPath(join(folder, 'web')), store, askerFor);
  }

  static #privateCount = 0;
  static forPrivate(askerFor: (contents: WebContents) => Asker | null): Space {
    // Without `persist:` Chromium keeps it all in memory. A new name each time starts empty.
    Space.#privateCount += 1;
    return new Space(session.fromPartition(`private-${Space.#privateCount}`), null, askerFor);
  }

  /** For pages that Gloren checks as a stranger. It has no sign-ins, and is emptied after each page. */
  static forChecks(): Space {
    return new Space(session.fromPartition('checks'), null, () => null, { forgets: true });
  }

  /** Empty it, if that is what it is for. The person's own space keeps everything. */
  async forgetVisit(): Promise<void> {
    if (this.#forgets) await this.session.clearData();
  }

  /**
   * Nobody looks at this page. It gets no permission, whatever its site may do
   * in a tab, downloads nothing, and cannot make the system ask for a passkey.
   * To be said before it loads.
   */
  leaveUnattended(contents: WebContents): void {
    this.#unattended.add(contents);
  }

  get isPrivate(): boolean {
    return this.store === null;
  }

  #guardPermissions(): void {
    const web = this.session;
    web.setPermissionRequestHandler((contents, permission, callback, details) => {
      if (this.#unattended.has(contents)) return callback(false);
      const origin = originOf(details.requestingUrl);
      const asker = this.#askerFor(contents);
      if (permission === 'openExternal') {
        const url = 'externalURL' in details ? details.externalURL : undefined;
        // The tab opens it once the person says yes. Chromium never does.
        if (asker && url && mayOpenExternally(url)) asker.askExternal(origin, url);
        return callback(false);
      }
      const rule = permissionRule(permission, details as { mediaTypes?: string[] });
      if (rule === 'grant' || rule === 'refuse' || !origin || !asker) {
        return callback(rule === 'grant');
      }
      const settled = settledAnswer(rule, (wanted) => this.decision(origin, wanted));
      if (settled !== null) return callback(settled);
      void (async () => {
        for (const wanted of rule) {
          if (this.decision(origin, wanted) === 'allow') continue;
          if (!(await asker.askPermission(origin, wanted))) return callback(false);
        }
        callback(true);
      })();
    });
    web.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      if (contents && this.#unattended.has(contents)) return false;
      const origin = originOf(details.requestingUrl ?? requestingOrigin);
      const rule = permissionRule(permission, details);
      if (rule === 'grant') return true;
      return origin !== null && settledAnswer(rule, (one) => this.decision(origin, one)) === true;
    });
    // Choosing a device needs a list that Gloren does not have yet.
    web.setDevicePermissionHandler(() => false);
  }

  decision(origin: string, permission: SitePermission): Decision | null {
    return this.store
      ? this.store.getDecision(origin, permission)
      : (this.#privateDecisions.get(`${origin} ${permission}`)?.decision ?? null);
  }

  decide(origin: string, permission: SitePermission, decision: Decision | null): void {
    const key = `${origin} ${permission}`;
    if (this.store) {
      if (decision) this.store.setDecision(origin, permission, decision);
      else this.store.forgetDecision(origin, permission);
    } else if (decision) this.#privateDecisions.set(key, { origin, permission, decision });
    else this.#privateDecisions.delete(key);
  }

  decisions(origin: string): SiteDecision[] {
    return this.store
      ? this.store.getDecisions(origin)
      : [...this.#privateDecisions.values()].filter((entry) => entry.origin === origin);
  }

  ignoreCertificate(host: string, fingerprint: string): void {
    this.#ignoredCertificates.add(`${host}|${fingerprint}`);
  }
  ignoresCertificate(host: string, fingerprint: string): boolean {
    return this.#ignoredCertificates.has(`${host}|${fingerprint}`);
  }
  ignoresCertificateOf(host: string): boolean {
    return [...this.#ignoredCertificates].some((entry) => entry.startsWith(`${host}|`));
  }

  /** Delete what one site keeps on this computer. */
  async clearSite(origin: string): Promise<void> {
    await this.session.clearData({ dataTypes: [...SITE_DATA], origins: [origin] });
  }

  async clear(what: readonly Clearable[]): Promise<void> {
    if (what.includes('cookies')) {
      await this.session.clearData({ dataTypes: [...SITE_DATA] });
      await this.session.clearAuthCache();
    }
    if (what.includes('cache')) {
      await this.session.clearData({ dataTypes: ['cache'] });
      await this.session.clearCodeCaches({});
      await this.session.clearHostResolverCache();
    }
    if (what.includes('downloads')) this.downloads.forgetFinished();
    for (const one of ['history', 'permissions'] as const) {
      if (what.includes(one)) this.store?.clear(one);
    }
  }

  /** Write out what Chromium still holds in memory. */
  async flush(): Promise<void> {
    this.session.flushStorageData();
    await this.session.cookies.flushStore();
  }
}

export const profileFolder = (): string => join(app.getPath('userData'), 'profiles', 'default');

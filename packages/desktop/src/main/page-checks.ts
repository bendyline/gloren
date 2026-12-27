import { type CheckProblem, originOf } from '@bendyline/gloren';
import { net, BrowserWindow, type WebContents } from 'electron';
import type { RulesFor } from './entry-rules.ts';
import type { DueWatch, PageArchive } from './page-archive.ts';
import type { Changes } from './page-changes.ts';
import { takeCopy } from './page-copy.ts';
import { readPage } from './page-text.ts';
import type { Space } from './space.ts';
import { pagePreferences } from './tab.ts';
import { lookOf } from './version-keeper.ts';

const HOUR = 3_600_000;
const WEEK = 168 * HOUR;
const FIRST_LOOK_MS = 10_000;
const LOOK_EVERY_MS = 60_000;
const ANSWER_MS = 45_000;
/** Nobody waits for these, so they may take their time. */
const SETTLE = { quiet: 2_500, longest: 20_000 };
/** A page with less of its text than this is more likely broken than changed. */
const LEAST_LEFT = 0.25;

/** When to look at a page again. One that keeps failing is asked ever more rarely. */
export function nextCheck({
  checkedAt,
  every,
  failures,
}: Pick<DueWatch, 'checkedAt' | 'every' | 'failures'>): number {
  if (checkedAt === null) return 0;
  const usual = every * HOUR;
  if (failures === 0) return checkedAt + usual;
  return checkedAt + Math.max(usual, Math.min(WEEK, HOUR * 2 ** failures));
}

const siteOf = (url: string): string =>
  URL.canParse(url) ? new URL(url).host.replace(/^www\./, '') : '';
const SIGN_IN = /\b(?:log[-_]?in|sign[-_]?in|sso|auth|authwall|accounts)\b/i;
const asksToSignIn = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { host, pathname } = new URL(url);
  return SIGN_IN.test(host + pathname);
};

/** Whether this is another site, or the same one without encryption. */
export const leadsAway = (address: string, url: string): boolean =>
  siteOf(url) !== siteOf(address) || (address.startsWith('https:') && !url.startsWith('https:'));

/** What it means that a page led to this address. Null when all is well. */
export function problemOf(address: string, url: string): CheckProblem | null {
  if (asksToSignIn(url) && !asksToSignIn(address)) return 'sign-in';
  return leadsAway(address, url) ? 'moved' : null;
}

type Found = CheckProblem | 'same' | 'changed' | null;

interface ChecksOptions {
  readonly archive: PageArchive;
  /** Where Gloren is a stranger to every site. */
  readonly strangers: Space;
  /** The person's own, with their sign-ins. */
  readonly profile: Space;
  /** Whether the person allowed Gloren to check this site with their sign-in. */
  signedIn(origin: string): boolean;
  readonly rulesFor: RulesFor;
  changed(): void;
  tell(watch: DueWatch, changes: Changes): void;
}

/**
 * Looks at the pages that the person asked Gloren to look at, one at a time and
 * out of sight. It visits them as a stranger, or as the person where they
 * allowed that for the site. It loads the page, reads it, and leaves.
 */
export class PageChecks {
  readonly #options: ChecksOptions;
  #timer: NodeJS.Timeout | null = null;
  #last: Promise<unknown> = Promise.resolve();
  readonly #waiting = new Set<string>();
  #visit: { readonly address: string; readonly window: BrowserWindow } | null = null;
  #stopped = false;

  constructor(options: ChecksOptions) {
    this.#options = options;
  }

  start(): void {
    const look = () => {
      this.#checkDue();
      this.#timer = setTimeout(look, LOOK_EVERY_MS);
    };
    this.#timer = setTimeout(look, FIRST_LOOK_MS);
  }

  /** Leave the page that is being looked at, or only one of this site. Its check counts as not done. */
  leave(origin?: string): void {
    if (!this.#visit || (origin && originOf(this.#visit.address) !== origin)) return;
    this.#visit.window.destroy();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.leave();
  }

  isChecking(address: string): boolean {
    return this.#waiting.has(address);
  }

  #checkDue(): void {
    if (this.#waiting.size > 0 || !net.isOnline()) return;
    const now = Date.now();
    for (const watch of this.#options.archive.getWatches()) {
      if (nextCheck(watch) <= now) void this.check(watch.address);
    }
  }

  /** Look at a watched page, after those that are waiting already. */
  check(address: string): Promise<void> {
    if (this.#waiting.has(address)) return Promise.resolve();
    this.#waiting.add(address);
    this.#options.changed();
    const done = this.#last.then(async () => {
      try {
        if (!this.#stopped) await this.#check(address);
      } catch (error) {
        console.warn(`[versions] ${(error as Error).message}`);
      } finally {
        this.#waiting.delete(address);
        if (!this.#stopped) this.#options.changed();
      }
    });
    this.#last = done;
    return done;
  }

  async #check(address: string): Promise<void> {
    const { archive, tell, rulesFor } = this.#options;
    const [watch] = archive.getWatches(address);
    if (!watch) return;
    const signedIn = this.#options.signedIn(originOf(address) ?? '');
    const decidedOtherwise = () => this.#options.signedIn(originOf(address) ?? '') !== signedIn;
    // A stranger sees another page than the person does, so each is only compared with itself.
    const source = signedIn ? 'signed-in-check' : 'check';
    const found: { changes: Changes | null } = { changes: null };
    const result = await this.#look(address, signedIn, async (contents, ledTo) => {
      const rules = rulesFor(contents.getURL());
      const read = await readPage(contents, SETTLE, rules);
      const url = contents.isDestroyed() ? '' : contents.getURL();
      const problem = problemOf(address, ledTo() ?? url);
      if (problem) return problem;
      if (read?.secret) return 'sign-in';
      if (!read?.text) return 'empty';
      const look = lookOf(read, { address, url, source }, rules);
      const before = await archive.latest(address, source);
      const lostText =
        before && before.text.length > 500 && read.text.length < before.text.length * LEAST_LEFT;
      const lostEntries = before?.hadEntries && rules.entries && !look.entries;
      // Twice in a row, it is what the page is like now.
      if ((lostText || lostEntries) && watch.problem !== 'empty') return 'empty';
      // The person may have changed their mind meanwhile.
      if (archive.getWatches(address).length === 0 || decidedOtherwise()) return null;
      const kept = await archive.keep(look, () => takeCopy(contents, archive));
      found.changes = kept.changes;
      return kept.kind === 'changed' ? 'changed' : 'same';
    });
    if (this.#stopped) return;
    if (decidedOtherwise()) return this.#check(address);
    if (result === null) return;
    archive.recordCheck(address, Date.now(), result);
    if (found.changes && watch.notify) tell(watch, found.changes);
  }

  /** Null when Gloren left before the page was read. */
  async #look(
    address: string,
    signedIn: boolean,
    /** `ledTo` is where the page wanted to go and was not let. */
    use: (contents: WebContents, ledTo: () => string | null) => Promise<Found>,
  ): Promise<Found> {
    const space = signedIn ? this.#options.profile : this.#options.strangers;
    const window = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        ...pagePreferences(space),
        plugins: false,
        disableDialogs: true,
        // `leaveUnattended` forbids passkeys. A page from a service worker escapes that, but sees none.
        disableBlinkFeatures: 'WebAuth',
        backgroundThrottling: false,
        // Draws without being on the screen. Many pages load nothing until they are drawn.
        offscreen: true,
      },
    });
    this.#visit = { address, window };
    const { webContents: contents } = window;
    space.leaveUnattended(contents);
    const led: { to: string | null } = { to: null };
    if (signedIn) {
      // What the person allowed is for this site. Nothing takes their sign-in on to another.
      const stay = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
        if (!event.isMainFrame || !leadsAway(address, event.url)) return;
        event.preventDefault();
        led.to = event.url;
      };
      contents.on('will-frame-navigate', stay);
      contents.on('will-redirect', stay);
    }
    contents.setAudioMuted(true);
    contents.setFrameRate(4);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      const status = await new Promise<number>((resolve) => {
        const timer = setTimeout(resolve, ANSWER_MS, 0);
        contents.once('did-navigate', (_event, _url, code) => resolve(code));
        contents.once('destroyed', () => {
          clearTimeout(timer);
          resolve(0);
        });
        // It rejects when nothing answers, and when the page goes on to another at once.
        contents.loadURL(address).catch(() => resolve(0));
      });
      if (window.isDestroyed()) return null;
      if (status === 0) return led.to ? problemOf(address, led.to) : 'unreachable';
      if (status === 401) return 'sign-in';
      if (status === 404 || status === 410) return 'not-found';
      if (status >= 400) return 'refused';
      const result = await use(contents, () => led.to);
      return window.isDestroyed() ? null : result;
    } finally {
      this.#visit = null;
      if (!window.isDestroyed()) window.destroy();
      await space.forgetVisit().catch(() => {});
    }
  }
}

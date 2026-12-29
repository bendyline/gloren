import {
  type AdviceBrief,
  type Destination,
  INTERNAL_TITLES,
  type InternalPage,
  type LoadStep,
  type PageProblem,
  type PageRequest,
  type PinState,
  type RequestAnswer,
  type Security,
  type SitePermission,
  type TabNotice,
  type TabState,
  internalUrl,
  isSamePage,
  isWebUrl,
  originOf,
  parseInternalUrl,
  unreadIn,
  withoutUnread,
} from '@bendyline/gloren';
import {
  type BrowserWindowConstructorOptions,
  type Certificate,
  type WebContents,
  WebContentsView,
  type WebPreferences,
  dialog,
  shell,
} from 'electron';
import { iconFrom, pagePicture } from './page-text.ts';
import { mayOpenExternally } from './permissions.ts';
import type { Space } from './space.ts';
import { PICTURE_ICON, type PinnedPage, type SavedTab, indexOfPin, newId } from './store.ts';

const ABORTED = -3;
/** Failures to connect at all, after which plain HTTP is worth a try. Never a bad certificate. */
const NO_HTTPS = new Set([-100, -101, -102, -104, -107, -109, -113, -118, -324]);
/** Chromium lets a click count for this long, too. */
const GESTURE_MS = 5_000;
/** What only a person does, by its name in `input-event`. */
const PRESSES: ReadonlySet<string> = new Set(['mouseDown', 'rawKeyDown', 'keyDown', 'gestureTap']);
const LARGEST_ICON = 256 * 1024;
/** Of a picture that becomes an icon. */
const LARGEST_PICTURE = 4 * 1024 * 1024;
const MOST_ENTRIES = 50;
const MOST_REQUESTS = 4;

/** Every web page gets exactly these. No preload: a page has nothing of Gloren's to attack. */
export function pagePreferences(space: Space): WebPreferences {
  return {
    session: space.session,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    webviewTag: false,
    // Chromium's own PDF viewer. It enables nothing else.
    plugins: true,
    safeDialogs: true,
    autoplayPolicy: 'document-user-activation-required',
    scrollBounce: true,
  };
}

/** What a tab needs from the window it is in. */
export interface TabOwner {
  readonly space: Space;
  changed(): void;
  /** The notebook, history or decisions changed. */
  dataChanged(): void;
  /** When a check found something new at an address, if the person was not there since. */
  unseenChange(url: string): number | null;
  advice(tab: Tab): AdviceBrief | null;
  tabClosed(tab: Tab): void;
  attach(tab: Tab): void;
  /** Take in a page that another opened, and return it. */
  adopt(options: BrowserWindowConstructorOptions, how: Opening): WebContents;
  /** A page is there, though perhaps not all of it. */
  arrived(tab: Tab): void;
  /** The person pressed a button or a key in the page. */
  touched(tab: Tab): void;
  showStatus(tab: Tab, url: string): void;
  setPageFullScreen(tab: Tab, on: boolean): void;
  pressed(input: Electron.Input): boolean;
  showContextMenu(tab: Tab, params: Electron.ContextMenuParams): void;
}

export interface Opening {
  readonly url: string;
  readonly place: 'tab' | 'background-tab' | 'popup';
  readonly opener: Tab;
}

/** One page that came into a tab. Another page, or the same one loaded again, is another object. */
export interface ArrivedPage {
  /** Without an error from the server. */
  readonly ok: boolean;
  /** Whether its server lets browsers write it to disk. */
  readonly mayStore: boolean;
}

/** An icon, and where it is from. */
interface SiteIcon {
  /** Of a picture that stands in for an icon, this starts with `PICTURE_ICON`. */
  readonly url: string;
  /** A `data:` URL. */
  readonly data: string;
}
const isOwnIcon = (icon: SiteIcon | null | undefined): icon is SiteIcon =>
  !!icon && !icon.url.startsWith(PICTURE_ICON);

/** What the person pinned, as it was then. Its title is empty until the page has loaded. */
export interface TabPin extends PinnedPage {
  /** A `data:` URL. */
  readonly icon: string | null;
}

/** `gone`: the page left, or the tab closed, before the person answered. */
type Settled = RequestAnswer | { readonly kind: 'gone' };

interface PendingRequest {
  readonly shown: PageRequest;
  settle(answer: Settled): void;
}

export class Tab {
  readonly id = newId();
  readonly owner: TabOwner;
  view: WebContentsView | null = null;
  /** Only the window pins and unpins, as it also has to move the tab. */
  pin: TabPin | null = null;

  #internal: InternalPage | null = null;
  /** Whether the built-in page comes before the web page, as a new tab does, or was opened over it. */
  #internalFirst = false;
  #startedAt: InternalPage | null = null;

  /** Kept from the last run. The page loads when the tab is first shown. */
  #saved: SavedTab | null = null;
  #load: LoadStep = 'idle';
  /** What the person typed, until the page has arrived. Only such an address shows early. */
  #typed: string | null = null;
  #httpFallback: { from: string; to: string } | null = null;
  #countsAsVisit = true;
  /** No page in it gets into the history. */
  #isUntold = false;
  #visited: string | null = null;
  #problem: PageProblem | null = null;
  #certificate: { host: string; fingerprint: string } | null = null;
  #icon: (SiteIcon & { readonly page: string }) | null = null;
  /** How often a page said which icons it has, and whether the one that is there now did. */
  #iconsSaid = 0;
  #hasSaidIcons = false;
  #requests: PendingRequest[] = [];
  #gestureAt = 0;
  /** Opened by a page, and nothing has loaded in it yet. */
  #blank = false;
  #page: ArrivedPage | null = null;

  constructor(owner: TabOwner) {
    this.owner = owner;
  }

  static internal(owner: TabOwner, page: InternalPage): Tab {
    const tab = new Tab(owner);
    tab.#internal = page;
    tab.#internalFirst = true;
    tab.#startedAt = page;
    return tab;
  }

  static saved(owner: TabOwner, saved: SavedTab, internal: InternalPage | null): Tab {
    const tab = internal ? Tab.internal(owner, internal) : new Tab(owner);
    if (saved.entries.length > 0) tab.#saved = saved;
    if (internal && saved.entries.length > 0) tab.#internalFirst = false;
    // The page only loads when the person goes there, and until then the icon says what it is.
    const iconOf = (page: string) => owner.space.store?.getIcon(page) ?? null;
    const { pin } = saved;
    if (pin) tab.pin = { ...pin, icon: iconOf(pin.url)?.data ?? null };
    const page = saved.entries[saved.index]?.url;
    const icon = page && iconOf(page);
    if (icon) tab.#icon = { ...icon, page };
    return tab;
  }

  /** A page whose address is nobody's business later, as it has in it what the person wrote. */
  static untold(owner: TabOwner, url: string): Tab {
    const tab = Tab.opened(owner, {}, url);
    tab.#isUntold = true;
    return tab;
  }

  static opened(owner: TabOwner, options: BrowserWindowConstructorOptions, url: string): Tab {
    const tab = new Tab(owner);
    const guest = (options as { webContents?: WebContents }).webContents;
    tab.#blank = true;
    tab.#create(guest);
    // Without a page of its own, as after a middle click, there is something left to load.
    if (!guest) tab.#start(url);
    return tab;
  }

  get pinned(): boolean {
    return this.pin !== null;
  }

  /** Whether the pinned page is there, and not one that the person went on to. */
  get atPin(): boolean {
    return this.pin !== null && isSamePage(this.url, this.pin.url);
  }

  /** The page that is there, to pin it. */
  asPin(): TabPin {
    const { url } = this;
    if (this.#internal) return { url, title: this.title, icon: null };
    // Until a page is there, its title is only the name of its host.
    const isThere = this.#load === 'idle' && !this.#problem;
    return { url, title: isThere ? this.title : '', icon: this.#iconFor(url) };
  }

  get contents(): WebContents | null {
    const contents = this.view?.webContents;
    return contents && !contents.isDestroyed() ? contents : null;
  }

  get internal(): InternalPage | null {
    return this.#internal;
  }

  /** The page that is there now, or null while none is. */
  get page(): ArrivedPage | null {
    return this.#problem ? null : this.#page;
  }

  /** The address of the web page, even while a built-in page covers it. */
  get webUrl(): string {
    const saved = this.#saved?.entries[this.#saved.index]?.url;
    return this.#typed ?? this.#problem?.url ?? saved ?? this.contents?.getURL() ?? '';
  }

  get url(): string {
    return this.#internal ? internalUrl(this.#internal) : this.webUrl;
  }

  get title(): string {
    if (this.#internal) return INTERNAL_TITLES[this.#internal];
    const saved = this.#saved?.entries[this.#saved.index]?.title;
    if (this.#typed || this.#problem) return hostOf(this.webUrl) || this.webUrl;
    return saved || this.contents?.getTitle() || hostOf(this.webUrl) || 'Untitled';
  }

  /** Whether the web page itself is what the person should see. */
  get showsPage(): boolean {
    return this.#internal === null && this.#problem === null && this.view !== null;
  }

  /** Whether the person has this tab before them, and not another one. */
  get isInFront(): boolean {
    return this.view?.getVisible() ?? false;
  }

  state(): TabState {
    const contents = this.contents;
    const history = contents?.navigationHistory;
    const saved = this.#saved;
    const hasPage = this.#problem !== null || saved !== null || !!contents?.getURL();
    const { url } = this;
    const pageBack = saved ? saved.index > 0 : (history?.canGoBack() ?? false);
    const pageForward = saved
      ? saved.index < saved.entries.length - 1
      : (history?.canGoForward() ?? false);
    return {
      id: this.id,
      internal: this.#internal,
      url,
      title: this.title,
      icon: this.#internal ? null : this.#iconFor(url),
      load: this.#load,
      canGoBack: this.#internal ? hasPage && !this.#internalFirst : pageBack || !!this.#startedAt,
      canGoForward: this.#internal ? hasPage && this.#internalFirst : pageForward,
      security: this.#security(url),
      problem: this.#internal ? null : this.#problem,
      requests: this.#internal ? [] : this.#requests.map(({ shown }) => shown),
      audible: contents?.isCurrentlyAudible() ?? false,
      muted: contents?.isAudioMuted() ?? false,
      pin: this.#pinState(),
      atPin: this.atPin,
      remembered: this.owner.space.store?.isBookmarked(url) ?? false,
      notice: this.#internal ? null : this.#notice(url),
      advice: this.owner.advice(this),
      zoom: contents?.getZoomFactor() ?? 1,
    };
  }

  #pinState(): PinState | null {
    const { pin } = this;
    if (!pin) return null;
    const internal = parseInternalUrl(pin.url);
    const title = pin.title || (this.atPin ? this.title : hostOf(pin.url));
    return {
      internal,
      // How much was new when the person pinned it says nothing about now.
      title: internal ? INTERNAL_TITLES[internal] : withoutUnread(title),
      icon: pin.icon,
    };
  }

  #iconFor(url: string): string | null {
    return this.#icon && originOf(this.#icon.page) === originOf(url) ? this.#icon.data : null;
  }

  #notice(url: string): TabNotice | null {
    // Of the page in front, the question itself is there to see.
    if (this.#requests.length > 0 && !this.isInFront) return { kind: 'asks' };
    const at = this.owner.unseenChange(url);
    if (at !== null) return { kind: 'changed', at };
    // Beside the title of a pinned page, a number from another site would be wrong.
    const isElsewhere = this.pin !== null && originOf(this.pin.url) !== originOf(url);
    // What a page counted in the last run says nothing about now.
    const count = this.#saved || this.#problem || isElsewhere ? 0 : unreadIn(this.title);
    return count > 0 ? { kind: 'unread', count } : null;
  }

  #security(url: string): Security {
    if (this.#internal || !isWebUrl(url)) return 'internal';
    if (this.#problem) return 'unknown';
    if (new URL(url).protocol === 'http:') return 'insecure';
    return this.owner.space.ignoresCertificateOf(new URL(url).host)
      ? 'certificate-ignored'
      : 'secure';
  }

  /** What to keep for the next run. Null for a tab with nothing in it. */
  save(): SavedTab | null {
    // The icon is in the store already.
    const pin = this.pin && { url: this.pin.url, title: this.pin.title };
    if (this.#saved) return { ...this.#saved, internal: this.#internal, pin };
    const history = this.contents?.navigationHistory;
    const all = history?.getAllEntries().map(({ url, title }) => ({ url, title })) ?? [];
    const active = history?.getActiveIndex() ?? 0;
    const from = Math.max(0, active - MOST_ENTRIES + 1);
    const entries = all.slice(from, active + 6).filter(({ url }) => isWebUrl(url));
    const index = Math.max(
      0,
      all.slice(from, active + 1).filter(({ url }) => isWebUrl(url)).length - 1,
    );
    if (entries.length === 0 && !this.#internal) return null;
    return { internal: this.#internal, pin, entries, index };
  }

  // Going places

  go(destination: Destination): void {
    this.#httpFallback = null;
    if (destination.kind === 'internal') this.showInternal(destination.page);
    else if (destination.kind === 'external') this.askExternal(null, destination.url);
    else if (destination.kind === 'refused') {
      this.#internal = null;
      this.#problem = { kind: 'refused', url: destination.url, code: '', canContinue: false };
      this.owner.changed();
    } else {
      const { url } = destination;
      if (destination.kind === 'web' && destination.assumedHttps) {
        this.#httpFallback = { from: url, to: url.replace(/^https:/, 'http:') };
      }
      this.#start(url);
    }
  }

  #start(url: string): void {
    this.#saved = null;
    this.#internal = null;
    this.#typed = url;
    this.#load = 'waiting';
    this.#create();
    // A failure arrives as an event as well, with more to say.
    this.contents?.loadURL(url).catch(() => {});
    this.owner.changed();
  }

  showInternal(page: InternalPage): void {
    this.#internal = page;
    this.#internalFirst = this.view === null && this.#saved === null;
    if (this.#internalFirst) this.#startedAt = page;
    this.owner.changed();
  }

  goBack(): void {
    const { canGoBack } = this.state();
    if (!canGoBack) return;
    if (this.#internal) this.#internal = null;
    // Nothing was opened, so what was there before is still there.
    else if (this.#problem?.kind === 'refused' && this.contents) this.#problem = null;
    else if (this.#wake()?.navigationHistory.canGoBack()) this.contents?.navigationHistory.goBack();
    else {
      this.#internal = this.#startedAt;
      this.#internalFirst = true;
    }
    this.#wake();
    this.owner.changed();
  }

  /** Back to the page that the person pinned. What they saw last is then mostly a step forward. */
  goToPin(): void {
    const { pin } = this;
    if (!pin?.url || this.atPin) return;
    const internal = parseInternalUrl(pin.url);
    if (internal) {
      this.showInternal(internal);
      return;
    }
    const history = this.contents?.navigationHistory;
    const now = history?.getActiveIndex() ?? -1;
    const index = history ? indexOfPin(history.getAllEntries(), now, pin) : -1;
    if (!history || index < 0) {
      this.#start(pin.url);
      return;
    }
    this.#internal = null;
    if (index !== now) history.goToIndex(index);
    else {
      // It is still there, below a built-in page, or while another one has not come.
      if (this.#problem?.kind === 'refused') this.#problem = null;
      this.stop();
    }
    this.owner.changed();
  }

  goForward(): void {
    if (!this.state().canGoForward) return;
    if (this.#internal) this.#internal = null;
    else this.contents?.navigationHistory.goForward();
    this.#wake();
    this.owner.changed();
  }

  reload(ignoringCache = false): void {
    const problem = this.#problem;
    if (this.#internal || problem?.kind === 'refused') return;
    this.#countsAsVisit = false;
    if (problem && problem.kind !== 'crashed') {
      this.#start(problem.url);
      return;
    }
    if (ignoringCache) this.contents?.reloadIgnoringCache();
    else this.contents?.reload();
    this.owner.changed();
  }

  stop(): void {
    this.#typed = null;
    this.contents?.stop();
  }

  continueAnyway(): void {
    if (!this.#problem?.canContinue || !this.#certificate) return;
    const { host, fingerprint } = this.#certificate;
    this.owner.space.ignoreCertificate(host, fingerprint);
    this.#start(this.#problem.url);
  }

  /** Load a page kept from the last run, now that it is wanted. */
  #wake(): WebContents | null {
    const saved = this.#saved;
    if (saved && this.#internal === null) {
      this.#saved = null;
      this.#countsAsVisit = false;
      this.#load = 'waiting';
      this.#create();
      this.contents?.navigationHistory
        .restore({ entries: [...saved.entries], index: saved.index })
        .catch(() => {});
    }
    return this.contents;
  }

  shown(): void {
    this.#wake();
  }

  // Asking the person

  #ask(shown: PageRequest, answered: (answer: Settled) => void): void {
    // An event of Electron's may be what ends a question, so never answer from inside one.
    const settle = (answer: Settled) => void setImmediate(answered, answer);
    // A page that keeps asking does not get to fill the window.
    if (this.#requests.length >= MOST_REQUESTS) settle({ kind: 'gone' });
    else {
      this.#requests.push({ shown, settle });
      this.owner.changed();
    }
  }

  answer(id: string, answer: RequestAnswer): void {
    const request = this.#requests.find(({ shown }) => shown.id === id);
    if (!request) return;
    this.#requests = this.#requests.filter((other) => other !== request);
    request.settle(answer);
    this.owner.changed();
  }

  #dismissRequests(): void {
    const open = this.#requests;
    this.#requests = [];
    for (const { settle } of open) settle({ kind: 'gone' });
  }

  askPermission(origin: string, permission: SitePermission): Promise<boolean> {
    return new Promise((resolve) => {
      this.#ask({ kind: 'permission', id: newId(), origin, permission }, ({ kind }) => {
        if (kind === 'allow' || kind === 'block') {
          this.owner.space.decide(origin, permission, kind);
          this.owner.dataChanged();
        }
        resolve(kind === 'allow');
      });
    });
  }

  /** Whether what the person likes on a site should go into their notebook. */
  askLikes(origin: string): Promise<Settled['kind']> {
    return new Promise((resolve) => {
      this.#ask({ kind: 'likes', id: newId(), origin }, ({ kind }) => resolve(kind));
    });
  }

  askExternal(origin: string | null, url: string): void {
    if (!mayOpenExternally(url)) return;
    this.#ask({ kind: 'external', id: newId(), origin, url }, ({ kind }) => {
      if (kind === 'allow') shell.openExternal(url).catch(() => {});
    });
  }

  // The page

  #create(guest?: WebContents): void {
    if (this.view) return;
    this.view = new WebContentsView(
      guest ? { webContents: guest } : { webPreferences: pagePreferences(this.owner.space) },
    );
    // What a page sees behind it when it sets no color.
    this.view.setBackgroundColor('#ffffff');
    this.#listen(this.view.webContents);
    this.owner.attach(this);
  }

  #listen(contents: WebContents): void {
    const changed = () => this.owner.changed();

    contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument) return;
      this.#load = 'waiting';
      this.#dismissRequests();
      changed();
    });
    contents.on('did-navigate', (_event, url, status) => {
      this.#blank = false;
      this.#load = 'receiving';
      this.#problem = null;
      this.#certificate = null;
      this.#httpFallback = null;
      if (this.#icon && originOf(this.#icon.page) !== originOf(url)) this.#icon = null;
      this.#hasSaidIcons = false;
      this.#page = { ok: status < 400, mayStore: this.owner.space.mayStore(contents, url) };
      if (status < 400) this.#record(url, this.#typed !== null);
      this.#typed = null;
      this.#countsAsVisit = true;
      changed();
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      const page = (value: string) => value.split('#', 1)[0];
      if (this.#visited && page(url) !== page(this.#visited)) {
        this.#record(url, false);
        // It says nothing about its icons again.
        if (this.#icon) this.#keepIcon(url, this.#icon);
        if (this.#page) this.#page = { ...this.#page };
        this.owner.arrived(this);
      }
      changed();
    });
    contents.on('dom-ready', () => {
      if (this.#load === 'receiving') this.#load = 'rendering';
      this.owner.arrived(this);
      changed();
    });
    contents.on('did-stop-loading', () => {
      if (contents.isLoadingMainFrame()) return;
      this.#load = 'idle';
      this.#typed = null;
      if (this.pin && !this.pin.title && this.atPin && this.page?.ok) {
        this.pin = { ...this.pin, title: contents.getTitle() };
      }
      // Stopped before anything came, or it was a download: back to where the tab started.
      if (!this.#problem && !contents.getURL() && this.#startedAt && !this.#internal) {
        this.#internal = this.#startedAt;
        this.#internalFirst = true;
      }
      // Chromium names none where the page forbids pictures from its own address.
      if (this.page?.ok && !this.#hasSaidIcons) void this.#fetchIcon(contents, []);
      changed();
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame) return;
      // Stopped by the person, replaced by another page, or it became a download.
      if (code === ABORTED) return;
      const fallback = this.#httpFallback;
      this.#httpFallback = null;
      if (fallback && url === fallback.from && NO_HTTPS.has(code)) return this.#start(fallback.to);
      const bad = this.#certificate !== null && this.#certificate.host === new URL(url).host;
      this.#typed = null;
      this.#problem = {
        kind: bad ? 'certificate' : 'load',
        url,
        code: description,
        // A certificate that was taken back is known to be stolen or wrong.
        canContinue: bad && description !== 'ERR_CERT_REVOKED',
      };
      changed();
    });
    contents.on(
      'certificate-error',
      (event, url, _error, certificate: Certificate, callback, isMainFrame) => {
        event.preventDefault();
        const { host } = new URL(url);
        const { fingerprint } = certificate;
        const goOn = this.owner.space.ignoresCertificate(host, fingerprint);
        if (!goOn && isMainFrame) this.#certificate = { host, fingerprint };
        // Not from inside the event: a no ends the load that Electron is still telling about, which
        // crashed the whole app when a restored tab had a bad certificate (Electron 45.8.2).
        setImmediate(callback, goOn);
      },
    );
    contents.on('login', (event, _details, { host, port, realm, isProxy }, callback) => {
      event.preventDefault();
      const origin = `${host}:${port}`;
      this.#ask({ kind: 'sign-in', id: newId(), origin, realm, isProxy }, (answer) => {
        if (answer.kind === 'credentials') callback(answer.username, answer.password);
        else callback();
      });
    });
    contents.on('page-title-updated', (_event, title) => {
      const url = contents.getURL();
      if (this.#visited === url) this.owner.space.store?.setTitle(url, title);
      changed();
    });
    contents.on('page-favicon-updated', (_event, icons) => void this.#fetchIcon(contents, icons));
    contents.on('audio-state-changed', changed);
    contents.on('update-target-url', (_event, url) => this.owner.showStatus(this, url));
    contents.on('enter-html-full-screen', () => this.owner.setPageFullScreen(this, true));
    contents.on('leave-html-full-screen', () => this.owner.setPageFullScreen(this, false));
    contents.on('context-menu', (_event, params) => this.owner.showContextMenu(this, params));
    contents.on('input-event', (_event, { type }) => {
      if (!PRESSES.has(type)) return;
      this.#gestureAt = Date.now();
      this.owner.touched(this);
    });
    contents.on('before-input-event', (event, input) => {
      if (this.owner.pressed(input)) event.preventDefault();
    });
    contents.on('zoom-changed', (_event, direction) => this.zoom(direction));
    contents.on('will-prevent-unload', (event) => {
      const leave = dialog.showMessageBoxSync({
        type: 'question',
        message: 'Leave this page?',
        detail: `${hostOf(contents.getURL())} says that changes you made may not be saved.`,
        buttons: ['Leave', 'Stay'],
        defaultId: 1,
        cancelId: 1,
      });
      // Here to prevent the default means to leave.
      if (leave === 0) event.preventDefault();
    });
    contents.on('render-process-gone', (_event, { reason }) => {
      if (reason === 'clean-exit') return;
      this.#load = 'idle';
      this.#dismissRequests();
      this.#problem = { kind: 'crashed', url: contents.getURL(), code: reason, canContinue: false };
      changed();
    });
    // The page closed itself, or the person closed the tab.
    contents.once('destroyed', () => {
      this.#dismissRequests();
      this.owner.tabClosed(this);
    });
    contents.setWindowOpenHandler((details) => this.#open(details));
  }

  #open(details: Electron.HandlerDetails): Electron.WindowOpenHandlerResponse {
    const { url, disposition } = details;
    const origin = originOf(this.contents?.getURL() ?? '');
    if (!isWebUrl(url) && !/^(?:about:blank|blob:)/.test(url)) {
      this.askExternal(origin, url);
      return { action: 'deny' };
    }
    const { space } = this.owner;
    const asked = Date.now() - this.#gestureAt < GESTURE_MS;
    if (!asked && (!origin || space.decision(origin, 'popups') !== 'allow')) {
      if (origin && space.decision(origin, 'popups') === 'block') return { action: 'deny' };
      const pending = this.#requests.some(({ shown }) => shown.kind === 'popup');
      if (!pending) {
        this.#ask({ kind: 'popup', id: newId(), origin, url }, ({ kind }) => {
          if (origin && (kind === 'allow' || kind === 'block'))
            space.decide(origin, 'popups', kind);
          if (kind === 'allow') this.owner.adopt({}, { url, place: 'tab', opener: this });
          this.owner.dataChanged();
        });
      }
      return { action: 'deny' };
    }
    // One click opens one window.
    if (disposition === 'new-window') this.#gestureAt = 0;
    const place =
      disposition === 'new-window'
        ? 'popup'
        : disposition === 'background-tab'
          ? 'background-tab'
          : 'tab';
    return {
      action: 'allow',
      outlivesOpener: true,
      // Taking in Chromium's own new page, not making another, keeps `window.opener`, which
      // signing in with another account depends on.
      createWindow: (options) => this.owner.adopt(options, { url, place, opener: this }),
    };
  }

  #record(url: string, typed: boolean): void {
    this.#visited = url;
    if (!this.#countsAsVisit || this.#isUntold || !isWebUrl(url)) return;
    this.owner.space.store?.recordVisit(url, '', typed);
    this.owner.dataChanged();
  }

  async #fetchIcon(contents: WebContents, icons: readonly string[]): Promise<void> {
    this.#hasSaidIcons = true;
    this.#iconsSaid += 1;
    const said = this.#iconsSaid;
    const page = contents.getURL();
    const isThere = () => !contents.isDestroyed() && originOf(contents.getURL()) === originOf(page);
    // A page without an icon is no problem.
    let icon = await this.#loadIcon(icons[0]).catch(() => null);
    if (!icon) {
      if (!isThere() || this.#keepsIcon(page)) return;
      icon = await this.#pictureAsIcon(contents).catch(() => null);
      // Meanwhile, the page may have named an icon after all, or an earlier one has come.
      if (said !== this.#iconsSaid || !isThere() || this.#keepsIcon(page)) return;
    }
    if (!icon || !isThere()) return;
    this.#showIcon(page, icon);
    this.#keepIcon(page, icon);
    // Some pages, such as YouTube's, change their own address meanwhile. It is still their icon.
    if (contents.getURL() !== page) this.#keepIcon(contents.getURL(), icon);
  }

  #showIcon(page: string, icon: SiteIcon): void {
    this.#icon = { ...icon, page };
    // A pin keeps the first one that there is of its site.
    if (this.pin && !this.pin.icon && originOf(this.pin.url) === originOf(page)) {
      this.pin = { ...this.pin, icon: icon.data };
    }
    this.owner.changed();
  }

  /** Whether the site has an icon already. Pages name one that is not there, as X does at times. */
  #keepsIcon(page: string): boolean {
    if (isOwnIcon(this.#icon)) return true;
    const last = this.owner.space.store?.getIcon(page);
    if (!isOwnIcon(last)) return false;
    this.#showIcon(page, last);
    return true;
  }

  #keepIcon(page: string, { url, data }: SiteIcon): void {
    if (isWebUrl(page)) this.owner.space.store?.setIcon(page, url, data);
  }

  async #loadIcon(url = ''): Promise<SiteIcon | null> {
    if (/^data:image\//i.test(url)) return url.length <= LARGEST_ICON ? { url, data: url } : null;
    const file = await this.#fetch(url, LARGEST_ICON);
    // Some sites answer every address with a page.
    if (!file || file.type === 'text/html') return null;
    // Many servers say nothing useful about an .ico file.
    const image = /^image\/[\w.+-]+$/.test(file.type) ? file.type : 'image/x-icon';
    return { url, data: `data:${image};base64,${file.bytes.toString('base64')}` };
  }

  /** Where a site never had an icon, the picture that the page gives for itself says more than nothing. */
  async #pictureAsIcon(contents: WebContents): Promise<SiteIcon | null> {
    const url = (await pagePicture(contents)) ?? '';
    const file = await this.#fetch(url, LARGEST_PICTURE);
    if (!file || contents.isDestroyed()) return null;
    const data = await iconFrom(contents, file.bytes);
    return data ? { url: `${PICTURE_ICON}${url}`, data } : null;
  }

  async #fetch(url: string, largest: number): Promise<{ type: string; bytes: Buffer } | null> {
    if (!isWebUrl(url)) return null;
    const response = await this.owner.space.session.fetch(url, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok || Number(response.headers.get('content-length')) > largest) return null;
    const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim() ?? '';
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= largest ? { type, bytes } : null;
  }

  zoom(change: 'in' | 'out' | 'reset'): void {
    const { contents } = this;
    if (!contents) return;
    if (change === 'reset') contents.setZoomLevel(0);
    else {
      const level = contents.getZoomLevel() + (change === 'in' ? 0.5 : -0.5);
      contents.setZoomLevel(Math.min(9, Math.max(-7, level)));
    }
    this.owner.changed();
  }

  setMuted(muted: boolean): void {
    this.contents?.setAudioMuted(muted);
    this.owner.changed();
  }

  /** A page that was opened only to start a download would stay empty. */
  closeIfBlank(): void {
    if (this.#blank) this.contents?.close();
  }

  /** Close it, unless the page asks to stay and the person agrees. True once it is closed. */
  close(): Promise<boolean> {
    const { contents } = this;
    if (!contents) {
      this.owner.tabClosed(this);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const closed = () => resolve(true);
      contents.once('destroyed', closed);
      // Emitted after the question above, so by now it is known whether the page stays.
      contents.once('will-prevent-unload', (event) => {
        if (event.defaultPrevented) return;
        contents.off('destroyed', closed);
        resolve(false);
      });
      // A page that hangs or never loaded has nothing to say.
      const ask = !contents.isCrashed() && this.#problem === null;
      contents.close({ waitForBeforeUnload: ask });
    });
  }
}

export function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : '';
}

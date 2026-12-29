import { join } from 'node:path';
import {
  type AdviceBrief,
  type Command,
  type GoWhere,
  HOST_EVENT_CHANNEL,
  type HostEvent,
  INTERNAL_PAGES,
  type Insets,
  type InternalPage,
  type Mark,
  type WindowState,
  interpretAddress,
  isWebUrl,
  originOf,
} from '@bendyline/gloren';
import {
  BaseWindow,
  type BrowserWindowConstructorOptions,
  type Session,
  type WebContents,
  WebContentsView,
  dialog,
  nativeTheme,
  screen,
} from 'electron';
import { CardLayer } from './card-layer.ts';
import { showContextMenu, showEditMenu } from './menus.ts';
import { RENDERER_URL, STATUS_URL } from './renderer-origin.ts';
import { reservedCommand } from './shortcuts.ts';
import type { Space } from './space.ts';
import { type SavedTab, type SavedWindow, atStart } from './store.ts';
import { type Opening, Tab, type TabOwner, hostOf } from './tab.ts';

const PRELOAD = join(import.meta.dirname, '..', 'preload', 'preload.cjs');
const ASSETS = join(import.meta.dirname, '..', '..', 'assets');
/** The height of `.gl-titlebar`, which the system's own window buttons share. */
const TITLE_BAR = 44;
/** The height of `.gl-horizon`, between the title bar and the page. */
const HORIZON = 3;
/** The corners of the stage, `--gl-radius`. */
const STAGE_RADIUS = 6;
const NO_INSETS: Insets = { top: 0, left: 0, right: 0, bottom: 0 };
const MOST_CLOSED = 25;

export interface WindowApp {
  readonly uiSession: Session;
  run(command: Command, window: GlorenWindow): void;
  openWindow(options: WindowOptions): GlorenWindow;
  windowClosed(window: GlorenWindow): void;
  /** Tabs changed, so what is kept for the next run is out of date. */
  tabsChanged(): void;
  /** The person sees this page now. */
  pageShown(tab: Tab): void;
  unseenChange(url: string): number | null;
  /** They pressed a button or a key in it. */
  pageTouched(tab: Tab): void;
  /** What AI recommends on a page. Null where it has nothing to recommend. */
  advice(tab: Tab): AdviceBrief | null;
  /** The site shows on a post what the person did to it. */
  postMarked(window: GlorenWindow, id: string, marks: readonly Mark[]): void;
  /** Which of the posts with a card are in the list of the page in front. */
  postsThere(window: GlorenWindow, ids: readonly string[]): void;
  broadcast(event: HostEvent): void;
}

export interface WindowOptions {
  readonly kind: WindowState['kind'];
  readonly space: Space;
  readonly saved?: SavedWindow | undefined;
  readonly bounds?: Partial<Electron.Rectangle> | undefined;
}

const PLATFORM = ({ win32: 'windows', darwin: 'mac' } as const)[process.platform as string];

/**
 * One browser window. The interface fills it, and the page of the active tab
 * lies on top, on the stage that the interface leaves empty for it. While a list
 * hangs over the page, the interface is on top instead: it is transparent
 * where the page is, so nothing seems to move.
 */
export class GlorenWindow implements TabOwner {
  readonly window: BaseWindow;
  readonly ui: WebContentsView;
  readonly kind: WindowState['kind'];
  readonly space: Space;
  /** What AI recommends, beside the posts of the page in front. */
  readonly cards: CardLayer;
  readonly #app: WindowApp;

  #tabs: Tab[] = [];
  #active: Tab | null = null;
  readonly #closed: { tab: SavedTab; index: number }[] = [];
  /** Until the interface has measured them. */
  #insets: Insets = { ...NO_INSETS, top: TITLE_BAR + HORIZON };
  #raised = false;
  #pageFullScreen: Tab | null = null;
  #find: WindowState['find'] = null;
  #status: WebContentsView | null = null;
  #sending = false;
  #closing = false;
  /** What to keep of it, from when it began to close. */
  #leaving: SavedWindow | null = null;

  constructor(host: WindowApp, { kind, space, saved, bounds }: WindowOptions) {
    this.#app = host;
    this.kind = kind;
    this.space = space;
    const place = onScreen(saved?.bounds ?? bounds ?? null);
    this.window = new BaseWindow({
      width: 1280,
      height: 860,
      ...place,
      // The toolbar needs its room beside the window buttons.
      minWidth: kind === 'popup' ? 320 : 560,
      minHeight: 300,
      show: false,
      title: 'Gloren',
      icon: join(ASSETS, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      titleBarStyle: 'hidden',
      titleBarOverlay: this.#overlay(),
      trafficLightPosition: { x: 14, y: 15 },
      autoHideMenuBar: true,
      backgroundColor: this.#frame,
    });
    this.window.setMenuBarVisibility(false);

    this.ui = new WebContentsView({
      webPreferences: {
        preload: PRELOAD,
        session: host.uiSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
        // Its answers must not wait while a page is in front.
        backgroundThrottling: false,
        transparent: true,
      },
    });
    this.ui.setBackgroundColor('#00000000');
    this.window.contentView.addChildView(this.ui);
    this.ui.webContents.on('before-input-event', (event, input) => {
      if (this.pressed(input)) event.preventDefault();
    });
    this.ui.webContents.on('context-menu', (_event, { isEditable }) => {
      if (isEditable) showEditMenu(this.window);
    });
    this.ui.webContents.once('did-finish-load', () => this.window.show());
    this.cards = new CardLayer({
      window: this.window,
      session: host.uiSession,
      restack: () => this.#stack(),
      pressed: (input) => this.pressed(input),
      marked: (id, marks) => host.postMarked(this, id, marks),
      there: (ids) => host.postsThere(this, ids),
    });

    for (const event of ['resize', 'enter-full-screen', 'leave-full-screen'] as const) {
      this.window.on(event as 'resize', () => {
        this.#layout();
        this.changed();
      });
    }
    this.window.on('moved', () => host.tabsChanged());
    this.window.on('app-command', (_event, command) => {
      if (command === 'browser-backward') this.active?.goBack();
      if (command === 'browser-forward') this.active?.goForward();
    });
    this.window.on('swipe', (_event, direction) => {
      if (direction === 'left') this.active?.goBack();
      if (direction === 'right') this.active?.goForward();
    });
    this.window.on('close', (event) => {
      if (this.#closing) return;
      event.preventDefault();
      void this.close();
    });

    this.#layout();
    void this.ui.webContents.loadURL(RENDERER_URL);
    for (const tab of saved?.tabs.map(atStart) ?? []) {
      const internal = INTERNAL_PAGES.find((page) => page === tab.internal) ?? null;
      if (tab.entries.length > 0 || internal) this.#insert(Tab.saved(this, tab, internal), null);
    }
    const first = this.#tabs[saved?.active ?? 0] ?? this.#tabs[0];
    if (first) this.activate(first);
  }

  get active(): Tab | null {
    return this.#active;
  }
  get tabs(): readonly Tab[] {
    return this.#tabs;
  }
  /** The web page in front, if one is. */
  get pageContents(): WebContents | null {
    return this.#active?.showsPage ? this.#active.contents : null;
  }
  tab(id: string): Tab | null {
    return this.#tabs.find((tab) => tab.id === id) ?? null;
  }

  get #dark(): boolean {
    return this.kind === 'private' || nativeTheme.shouldUseDarkColors;
  }

  /** The color of `--gl-frame`, which the interface leaves to the window around the stage. */
  get #frame(): string {
    return this.#dark ? '#17131c' : '#ece6ea';
  }

  #overlay(): Electron.TitleBarOverlay {
    return {
      // On Windows the title bar shows through.
      color: process.platform === 'win32' ? '#00000000' : this.#frame,
      symbolColor: this.#dark ? '#f4edf2' : '#2c2430',
      height: TITLE_BAR - 1,
    };
  }

  themeChanged(): void {
    this.window.setBackgroundColor(this.#frame);
    if (process.platform !== 'darwin') this.window.setTitleBarOverlay(this.#overlay());
  }

  // State

  state(): WindowState {
    return {
      kind: this.kind,
      platform: PLATFORM ?? 'linux',
      tabs: this.#tabs.map((tab) => tab.state()),
      activeId: this.#active?.id ?? null,
      pageFullScreen: this.#pageFullScreen !== null,
      windowFullScreen: this.window.isFullScreen(),
      find: this.#find,
      downloadsRunning: this.space.downloads.running,
    };
  }

  /** Tell the interface, once for all that changes in one go. */
  changed(): void {
    this.#place();
    this.#app.tabsChanged();
    if (this.#sending) return;
    this.#sending = true;
    setImmediate(() => {
      this.#sending = false;
      if (this.window.isDestroyed()) return;
      const state = this.state();
      this.window.setTitle(`${this.#active?.title ?? 'New tab'} – Gloren`);
      this.send({ kind: 'window', state });
    });
  }

  dataChanged(): void {
    this.#app.broadcast({ kind: 'data' });
    this.changed();
  }

  advice(tab: Tab): AdviceBrief | null {
    return this.kind === 'normal' ? this.#app.advice(tab) : null;
  }

  unseenChange(url: string): number | null {
    return this.kind === 'normal' ? this.#app.unseenChange(url) : null;
  }

  send(event: HostEvent): void {
    if (!this.ui.webContents.isDestroyed()) this.ui.webContents.send(HOST_EVENT_CHANNEL, event);
  }

  // Layout

  setInsets(insets: Insets): void {
    this.#insets = insets;
    this.#layout();
  }

  setOverlay(raised: boolean): void {
    this.#raised = raised;
    this.#stack();
  }

  #layout(): void {
    const { width, height } = this.window.getContentBounds();
    this.ui.setBounds({ x: 0, y: 0, width, height });
    this.#place();
  }

  /** Show the active page, in the part of the window that is its own, and hide the others. */
  #place(): void {
    if (this.window.isDestroyed()) return;
    const { width, height } = this.window.getContentBounds();
    const { top, left, right, bottom } = this.#pageFullScreen ? NO_INSETS : this.#insets;
    // A pop-up is too small for a stage, and a page that fills the screen has none.
    const flat = this.#pageFullScreen !== null || this.kind === 'popup';
    const stage = {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.max(0, width - Math.round(left) - Math.round(right)),
      height: Math.max(0, height - Math.round(top) - Math.round(bottom)),
    };
    for (const tab of this.#tabs) {
      if (!tab.view) continue;
      const visible = tab === this.#active && tab.showsPage;
      if (visible) {
        tab.view.setBounds(stage);
        tab.view.setBorderRadius(flat ? 0 : STAGE_RADIUS);
      }
      if (tab.view.getVisible() !== visible) tab.view.setVisible(visible);
    }
    this.cards.setStage(flat ? null : this.pageContents, stage);
  }

  /** What is added last is on top. Adding a view again only moves it. */
  #stack(): void {
    const { views } = this.cards;
    // While the interface is raised, the page is below it already.
    const layers = this.#raised ? [...views, this.ui] : [this.#active?.view, ...views];
    for (const view of [...layers, this.#status]) {
      if (view) this.window.contentView.addChildView(view);
    }
  }

  attach(tab: Tab): void {
    if (!tab.view) return;
    // A page starts below the interface until its tab is the active one.
    this.window.contentView.addChildView(tab.view, tab === this.#active ? undefined : 0);
    if (tab === this.#active) this.#stack();
    this.#place();
  }

  /** Electron makes the window fill the screen, and puts it back. Here the page fills the window. */
  setPageFullScreen(tab: Tab, on: boolean): void {
    if (on && tab === this.#active) this.#pageFullScreen = tab;
    else if (this.#pageFullScreen === tab) this.#pageFullScreen = null;
    this.#layout();
    this.changed();
  }

  /** The address of the link under the mouse, in the lower corner of the page as in other browsers. */
  showStatus(tab: Tab, url: string): void {
    if (tab !== this.#active || this.#pageFullScreen) return;
    if (!url) {
      this.#status?.setVisible(false);
      return;
    }
    if (!this.#status) {
      this.#status = new WebContentsView({
        webPreferences: { session: this.#app.uiSession, sandbox: true, transparent: true },
      });
      this.#status.setBackgroundColor('#00000000');
      this.#stack();
    }
    const bounds = this.window.getContentBounds();
    const gap = 8;
    const left = Math.round(this.#insets.left) + gap;
    const end = bounds.width - Math.round(this.#insets.right) - gap;
    const y = bounds.height - Math.round(this.#insets.bottom) - gap - 26;
    const mouse = screen.getCursorScreenPoint();
    const room = Math.max(120, Math.round((end - left) * 0.6));
    const size = { width: Math.min(room, 24 + url.length * 7), height: 26 };
    // Out of the way of the mouse, which may be on a link in that very corner.
    const inTheWay = mouse.y > bounds.y + y - 30 && mouse.x < bounds.x + left + size.width + 30;
    this.#status.setBounds({ x: inTheWay ? Math.max(left, end - size.width) : left, y, ...size });
    const text = encodeURIComponent(url.slice(0, 400));
    this.#status.webContents.loadURL(`${STATUS_URL}#${text}`).catch(() => {});
    this.#status.setVisible(true);
  }

  // Tabs

  activate(tab: Tab): void {
    if (this.#active !== tab) {
      this.closeFind();
      this.#status?.setVisible(false);
      this.#active = tab;
    }
    tab.shown();
    this.#stack();
    this.changed();
    this.arrived(tab);
    if (tab.internal === 'newtab') this.focusAddress();
    else tab.contents?.focus();
  }

  /** A page behind others was not seen yet. Nor is a pop-up a page that the person went to. */
  arrived(tab: Tab): void {
    if (tab === this.#active && tab.showsPage && this.kind === 'normal') this.#app.pageShown(tab);
  }

  touched(tab: Tab): void {
    if (this.kind === 'normal') this.#app.pageTouched(tab);
  }

  /** Counted from the end when negative. */
  activateAt(index: number): void {
    const tab = this.#tabs.at(index);
    if (tab) this.activate(tab);
  }

  #insert(tab: Tab, after: Tab | null): void {
    this.#put(tab, after ? this.#tabs.indexOf(after) + 1 : this.#tabs.length);
  }

  /** Every tab gets its place here, so that the pinned ones always come before the others. */
  #put(tab: Tab, index: number): void {
    const pinned = this.#tabs.filter((other) => other.pinned).length;
    const place = tab.pinned ? Math.min(index, pinned) : Math.max(index, pinned);
    this.#tabs.splice(place, 0, tab);
  }

  newTab(page: InternalPage = 'newtab'): Tab {
    const tab = Tab.internal(this, page);
    this.#insert(tab, null);
    this.activate(tab);
    return tab;
  }

  /** Open built-in pages where they already are, else in place of an empty new tab. */
  showInternal(page: InternalPage): void {
    const open = this.#tabs.find((tab) => tab.internal === page);
    if (open) this.activate(open);
    else if (this.#active?.internal === 'newtab') this.#active.showInternal(page);
    else this.newTab(page);
  }

  openUrl(url: string, { background = false, after = this.#active as Tab | null } = {}): void {
    const tab = Tab.opened(this, {}, url);
    this.#insert(tab, after);
    if (background) this.changed();
    else this.activate(tab);
  }

  /**
   * The form of a site with a draft in it, in a small window over this one. The person sends it there.
   */
  openComposer(url: string): void {
    const { x, y, width, height } = this.window.getBounds();
    const size = { width: Math.min(620, width), height: Math.min(640, height) };
    const popup = this.#app.openWindow({
      kind: 'popup',
      space: this.space,
      bounds: {
        ...size,
        x: Math.round(x + (width - size.width) / 2),
        y: Math.round(y + (height - size.height) / 3),
      },
    });
    popup.#take(Tab.untold(popup, url), null, true);
  }

  adopt(options: BrowserWindowConstructorOptions, { url, place, opener }: Opening): WebContents {
    if (place === 'popup') {
      const { width, height, x, y } = options;
      const popup = this.#app.openWindow({
        kind: 'popup',
        space: this.space,
        bounds: {
          width: width ?? 500,
          // A page asks for the size of its own part of the window.
          height: (height ?? 600) + TITLE_BAR + HORIZON,
          ...(x !== undefined && y !== undefined ? { x, y } : {}),
        },
      });
      return popup.#take(Tab.opened(popup, options, url), null, true);
    }
    return this.#take(Tab.opened(this, options, url), opener, place === 'tab');
  }

  #take(tab: Tab, after: Tab | null, activate: boolean): WebContents {
    this.#insert(tab, after);
    if (activate) this.activate(tab);
    else this.changed();
    return tab.contents as WebContents;
  }

  move(tab: Tab, index: number): void {
    this.#tabs = this.#tabs.filter((other) => other !== tab);
    this.#put(tab, index);
    this.changed();
  }

  /**
   * It becomes the last of the pinned tabs, or the first of the others. A pinned tab may show another
   * page by now. To pin that one as well leaves it where it is, and brings the first one back beside it.
   */
  setPinned(tab: Tab, pinned: boolean): void {
    const { pin } = tab;
    if (pinned ? tab.atPin : !pin) return;
    tab.pin = pinned ? tab.asPin() : null;
    if (!pinned || !pin) {
      this.move(tab, pinned ? this.#tabs.length : 0);
      return;
    }
    if (isWebUrl(pin.url)) {
      const entries = [{ url: pin.url, title: pin.title }];
      const first = Tab.saved(this, { internal: null, pin, entries, index: 0 }, null);
      first.pin = pin;
      this.#put(first, this.#tabs.indexOf(tab));
    }
    this.changed();
  }

  goToPin(tab: Tab): void {
    tab.goToPin();
    this.activate(tab);
  }

  async closeTab(tab: Tab): Promise<void> {
    const saved = tab.save();
    const index = this.#tabs.indexOf(tab);
    if (!(await tab.close())) return;
    if (saved && saved.entries.length > 0) this.#closed.push({ tab: saved, index });
    if (this.#closed.length > MOST_CLOSED) this.#closed.shift();
  }

  tabClosed(tab: Tab): void {
    const index = this.#tabs.indexOf(tab);
    if (index === -1) return;
    this.#tabs.splice(index, 1);
    if (this.window.isDestroyed()) return;
    if (tab.view) this.window.contentView.removeChildView(tab.view);
    if (this.#pageFullScreen === tab) this.setPageFullScreen(tab, false);
    if (this.#closing) return;
    if (this.#active === tab) {
      this.#active = null;
      const next = this.#tabs[index] ?? this.#tabs.at(-1);
      if (next) this.activate(next);
      else void this.close();
    }
    this.changed();
  }

  reopenClosed(): void {
    const last = this.#closed.pop();
    if (!last) return;
    const tab = Tab.saved(this, { ...last.tab, internal: null }, null);
    this.#put(tab, last.index);
    this.activate(tab);
  }

  cycle(step: 1 | -1): void {
    const index = this.#active ? this.#tabs.indexOf(this.#active) : 0;
    const next = this.#tabs.at((index + step) % this.#tabs.length);
    if (next) this.activate(next);
  }

  // Going places

  go(text: string, where: GoWhere): void {
    const engine = this.space.store?.getSettings().searchEngine ?? 'duckduckgo';
    const destination = interpretAddress(text, engine);
    if (!destination) return;
    if (destination.kind === 'internal' && where !== 'here') {
      this.showInternal(destination.page);
      return;
    }
    const active = this.#active;
    const isEmpty = active?.internal === 'newtab' && !active.pinned;
    const stays = where === 'here' || (where === 'own-tab' && isEmpty);
    const tab = active && stays ? active : this.newTab();
    tab.go(destination);
    if (tab.internal === null) tab.contents?.focus();
  }

  focusAddress(): void {
    this.ui.webContents.focus();
    this.send({ kind: 'focus-address' });
  }

  focusPage(): void {
    if (this.#active?.showsPage) this.#active.contents?.focus();
  }

  pressed(input: Electron.Input): boolean {
    const command = reservedCommand(input, process.platform);
    if (command) this.#app.run(command, this);
    return command !== null;
  }

  showContextMenu(tab: Tab, params: Electron.ContextMenuParams): void {
    showContextMenu(this, tab, params, (command) => this.#app.run(command, this));
  }

  // Finding text

  openFind(): void {
    if (!this.#active?.showsPage) return;
    this.#find ??= { text: '', current: 0, total: 0 };
    this.ui.webContents.focus();
    this.changed();
    this.send({ kind: 'open-find' });
  }

  find(text: string, forward: boolean, again: boolean): void {
    const contents = this.#active?.contents;
    if (!contents) return;
    if (!text) {
      contents.stopFindInPage('clearSelection');
      this.#find = { text, current: 0, total: 0 };
      this.changed();
      return;
    }
    this.#find = { text, current: this.#find?.current ?? 0, total: this.#find?.total ?? 0 };
    contents.removeAllListeners('found-in-page');
    contents.on('found-in-page', (_event, { activeMatchOrdinal, matches, finalUpdate }) => {
      if (!finalUpdate || !this.#find) return;
      this.#find = { ...this.#find, current: activeMatchOrdinal, total: matches };
      this.changed();
    });
    // Electron calls the first request of a search `findNext: true`.
    contents.findInPage(text, { forward, findNext: !again });
  }

  closeFind(): void {
    if (!this.#find) return;
    this.#active?.contents?.stopFindInPage('keepSelection');
    this.#find = null;
    this.focusPage();
    this.changed();
  }

  // Closing

  /** What to keep for the next run. As the window closes, its tabs go one by one, and still count. */
  save(): SavedWindow | null {
    if (this.#leaving) return this.#leaving;
    const tabs = this.#tabs.flatMap((tab) => {
      const saved = tab.save();
      return saved ? [{ tab, saved }] : [];
    });
    if (tabs.length === 0) return null;
    return {
      tabs: tabs.map(({ saved }) => saved),
      active: Math.max(
        0,
        tabs.findIndex(({ tab }) => tab === this.#active),
      ),
      bounds: this.window.getNormalBounds(),
    };
  }

  /** Close the window, unless a page asks to stay. True once it is closed. */
  async close(): Promise<boolean> {
    if (this.#closing) return true;
    this.#leaving = this.save();
    this.#app.tabsChanged();
    for (const tab of [...this.#tabs]) {
      // Shown first, so that the person sees which page asks.
      if (tab.contents && !(await this.#closeForGood(tab))) {
        // The window stays, with the tabs that are left.
        this.#leaving = null;
        this.#app.tabsChanged();
        return false;
      }
    }
    this.#closing = true;
    this.#app.windowClosed(this);
    this.#status?.webContents.close();
    this.cards.close();
    this.ui.webContents.close();
    this.window.destroy();
    return true;
  }

  async #closeForGood(tab: Tab): Promise<boolean> {
    this.#closing = true;
    try {
      return await tab.close();
    } finally {
      this.#closing = false;
    }
  }

  /** Delete what the site in front keeps here, once the person agrees. */
  async clearSite(): Promise<void> {
    const tab = this.#active;
    const origin = originOf(tab?.webUrl ?? '');
    if (!tab || !origin) return;
    const sure = await this.confirm(
      `Delete what ${hostOf(origin)} keeps on this computer?`,
      'This deletes its cookies and saved data, and signs you out of it.',
      'Delete',
    );
    if (!sure) return;
    await this.space.clearSite(origin);
    this.dataChanged();
    tab.reload();
  }

  async confirm(message: string, detail: string, action: string): Promise<boolean> {
    const { response } = await dialog.showMessageBox(this.window, {
      type: 'question',
      message,
      detail,
      buttons: [action, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    return response === 0;
  }
}

/** Where the window was, if that part of a screen is still there. */
function onScreen(bounds: Partial<Electron.Rectangle> | null): Partial<Electron.Rectangle> {
  if (!bounds) return {};
  const { x, y, width = 1280, height = 860 } = bounds;
  if (x === undefined || y === undefined) return { width, height };
  const { workArea } = screen.getDisplayMatching({ x, y, width, height });
  const visible =
    x < workArea.x + workArea.width - 60 &&
    x + width > workArea.x + 60 &&
    y >= workArea.y - 10 &&
    y < workArea.y + workArea.height - 60;
  return visible ? { x, y, width, height } : { width, height };
}

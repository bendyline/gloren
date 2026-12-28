import { mkdirSync, watch } from 'node:fs';
import { join } from 'node:path';
import {
  type Command,
  type HostEvent,
  accountRuleFor,
  actionsFor,
  entryRuleFor,
  isWebUrl,
  pageAddress,
  profileOf,
} from '@bendyline/gloren';
import {
  BaseWindow,
  Notification,
  type Session,
  type WebContents,
  app,
  clipboard,
  dialog,
  nativeTheme,
  protocol,
  session,
  shell,
} from 'electron';
import { Adviser } from './adviser.ts';
import { AiGate } from './ai-access.ts';
import { createAssistant, loadStandIn, serveAssistant } from './assistant.ts';
import { EntryPictures } from './entry-pictures.ts';
import { registerCardMethods, registerHostMethods } from './host-methods.ts';
import { LikeKeeper } from './like-keeper.ts';
import { setApplicationMenu } from './menus.ts';
import { NotebookHost, glorenHome } from './notebook-host.ts';
import { PageArchive } from './page-archive.ts';
import { sayChanges } from './page-changes.ts';
import { PageChecks } from './page-checks.ts';
import { PageMemory } from './page-memory.ts';
import { PageSearch } from './page-search.ts';
import { isLocalUrl, isTrustedRendererUrl } from './renderer-origin.ts';
import { serveRenderer } from './renderer-protocol.ts';
import { loadSiteData } from './site-data.ts';
import { Space, profileFolder } from './space.ts';
import { ProfileStore, archiveLimits, parseSavedWindows } from './store.ts';
import { type Tab, hostOf } from './tab.ts';
import { gezelTextModel } from './text-model.ts';
import { userAgent } from './user-agent.ts';
import { VersionKeeper } from './version-keeper.ts';
import { GlorenWindow, type WindowApp, type WindowOptions } from './window.ts';

const RENDERER_ROOT = join(import.meta.dirname, '..', 'renderer');
const SAVE_AFTER_MS = 1_000;

// These must run before the app is ready.
app.enableSandbox();
// Without a name of its own, Windows shows no notifications of an app.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'com.bendyline.gloren' : process.execPath);
}
app.userAgentFallback = userAgent(
  process.platform,
  process.versions.chrome ?? '',
  app.getVersion(),
);
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true } },
]);

/** Two copies would fight over one profile, so the second hands its work to the first. */
if (app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();

/** The interface gets no browser permissions and no network, whatever it is made to show. */
function lockDown(target: Session): void {
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.setDevicePermissionHandler(() => false);
  target.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: !isLocalUrl(url) }));
}

async function start(): Promise<void> {
  const folder = profileFolder();
  mkdirSync(folder, { recursive: true });
  let store: ProfileStore;
  try {
    store = new ProfileStore(join(folder, 'gloren.sqlite'));
  } catch (error) {
    dialog.showErrorBox('Gloren cannot open your profile', (error as Error).message);
    return app.quit();
  }

  const windows = new Set<GlorenWindow>();
  let quitting = false;

  const tabOf = (contents: WebContents): Tab | null => {
    for (const window of windows) {
      const tab = window.tabs.find((one) => one.contents === contents);
      if (tab) return tab;
    }
    return null;
  };

  const uiSession = session.fromPartition('gloren-interface');
  lockDown(uiSession);
  lockDown(session.defaultSession);
  uiSession.protocol.handle('app', (request) => serveRenderer(RENDERER_ROOT, request.url));

  const profile = Space.forProfile(folder, store, tabOf);
  let hidden: Space | null = null;

  const broadcast = (event: HostEvent) => {
    for (const window of windows) window.send(event);
  };
  const watchDownloads = (space: Space) => {
    space.downloads.onStart = (contents) => tabOf(contents)?.closeIfBlank();
    space.downloads.onChange = () => {
      for (const window of windows) {
        if (window.space !== space) continue;
        window.send({ kind: 'downloads', downloads: space.downloads.list() });
        window.changed();
      }
    };
  };
  watchDownloads(profile);

  // Versions of pages

  const archive = PageArchive.open(join(folder, 'pages'), archiveLimits(store.getSettings()));
  const search = new PageSearch(archive.folder);
  archive.useIndex(search);
  /** The tabs show some of it as well: the star, and what is new on a page. */
  const dataChanged = () => {
    broadcast({ kind: 'data' });
    for (const window of windows) window.changed();
  };
  // Whoever writes the file of a site tries it with this.
  const sites = loadSiteData(app.isPackaged ? undefined : process.env.GLOREN_SITE_DATA);
  const rulesFor = (url: string) => ({
    entries: entryRuleFor(sites, url),
    account: accountRuleFor(sites, url),
  });
  const keeper = new VersionKeeper(archive, store, rulesFor, dataChanged);
  const pictures = new EntryPictures(archive, rulesFor);
  const openInFront = (url: string) => {
    const window = [...windows].findLast(({ kind }) => kind === 'normal') ?? openNormal();
    window.openUrl(url);
    if (window.window.isMinimized()) window.window.restore();
    window.window.focus();
  };
  /** Notifications that are still there. One that nothing holds would not answer a click. */
  const told = new Set<Notification>();
  const checks = new PageChecks({
    archive,
    strangers: Space.forChecks(),
    profile,
    signedIn: (origin) => store.checksSignedIn(origin),
    rulesFor,
    changed: dataChanged,
    tell({ address, title }, changes) {
      // Only its title is the site's own words, and it says whose it is.
      const notification = new Notification({
        title: `Changed: ${hostOf(address)}`,
        body: `${title || address}\n${sayChanges(changes)}`,
      });
      told.add(notification);
      notification.once('click', () => {
        told.delete(notification);
        openInFront(address);
      });
      notification.once('close', () => told.delete(notification));
      notification.show();
    },
  });

  // The notebook. Gezel, which has the models, also has the one that finds out what notes mean.

  const standIn = app.isPackaged ? undefined : process.env.GLOREN_AI;
  const assistant = standIn ? await loadStandIn(standIn) : createAssistant(folder, store);
  const notebook = new NotebookHost({
    store,
    model: gezelTextModel(assistant),
    index: join(folder, 'notebook.sqlite'),
    home: glorenHome(),
    trash: (path) => shell.trashItem(path),
    changed() {
      dataChanged();
      likes.retry();
    },
  });
  const inNotebook = { notebook, store, archive, rulesFor, changed: dataChanged };
  const memory = new PageMemory(inNotebook);
  const likes = new LikeKeeper(inNotebook);

  // AI

  const gate = new AiGate(store, assistant);
  const adviser = new Adviser({
    store,
    archive,
    notebook,
    gate,
    host: assistant,
    rulesFor,
    actionsFor: (url) => actionsFor(sites, url),
    windows: () => windows,
    changed: dataChanged,
  });

  // Tabs for the next run

  let saving: NodeJS.Timeout | null = null;
  const saveNow = () => {
    if (saving) clearTimeout(saving);
    saving = null;
    const saved = [...windows]
      .filter(({ kind }) => kind === 'normal')
      .flatMap((window) => window.save() ?? []);
    // The last window to close is the one to open next time.
    if (saved.length > 0) store.setFact('windows', saved);
  };
  const saveSoon = () => {
    if (!quitting) saving ??= setTimeout(saveNow, SAVE_AFTER_MS);
  };

  const host: WindowApp = {
    uiSession,
    run,
    openWindow,
    broadcast,
    tabsChanged: saveSoon,
    pageShown(tab) {
      keeper.shown(tab);
      likes.shown(tab);
      adviser.shown(tab);
      const address = tab.page?.ok ? pageAddress(tab.webUrl) : null;
      if (address && archive.markSeen(address, Date.now())) dataChanged();
    },
    unseenChange(url) {
      const address = pageAddress(url);
      return address ? archive.unseenChange(address) : null;
    },
    pageTouched: (tab) => likes.pressed(tab),
    advice: (tab) => adviser.brief(tab),
    postMarked: (window, id, marks) => adviser.marked(window, id, marks),
    postsThere: (window, ids) => adviser.there(window, ids),
    windowClosed(window) {
      // Once for when it is the last one, and once without it for when others are still open.
      if (!quitting) saveNow();
      windows.delete(window);
      if (!quitting) saveNow();
      // Their hidden windows would keep Gloren open.
      if (windows.size === 0) {
        checks.leave();
        pictures.forget();
      }
      if (window.space.isPrivate && ![...windows].some(({ space }) => space.isPrivate)) {
        // Nothing holds the session any more, and it was only ever in memory.
        hidden?.downloads.cancelAll();
        hidden = null;
      }
    },
  };

  function openWindow(options: WindowOptions): GlorenWindow {
    const window = new GlorenWindow(host, options);
    windows.add(window);
    // The person may come back from a program in which they changed a note.
    window.window.on('focus', () => notebook.look());
    if (process.env.GLOREN_DEV === '1' && !app.isPackaged) reloadOnRebuild(window);
    return window;
  }
  function openPrivate(): GlorenWindow {
    if (!hidden) {
      hidden = Space.forPrivate(tabOf);
      watchDownloads(hidden);
    }
    const window = openWindow({ kind: 'private', space: hidden });
    window.newTab();
    return window;
  }
  function openNormal(): GlorenWindow {
    const window = openWindow({ kind: 'normal', space: profile });
    window.newTab();
    return window;
  }

  const front = (): GlorenWindow | null => {
    const focused = BaseWindow.getFocusedWindow();
    return [...windows].find(({ window }) => window === focused) ?? [...windows].at(-1) ?? null;
  };

  /** Private windows and pop-ups are not part of the profile, so its pages open in another window. */
  const profileWindow = (window: GlorenWindow) =>
    window.kind === 'normal' ? window : openNormal();

  /** Then the star shows the note, also of a page that was remembered before. */
  function remember(window: GlorenWindow): void {
    const { active: tab, space } = window;
    if (!tab?.showsPage || space.isPrivate || !isWebUrl(tab.webUrl)) return;
    // What fails here stays a bookmark, and gets its note later.
    memory.remember(tab).catch((error: Error) => console.warn(`[notebook] ${error.message}`));
    // The person writes there next, also after the shortcut, which they press in the page.
    window.ui.webContents.focus();
    window.send({ kind: 'remembered' });
  }

  const commands: Readonly<Record<Command, (window: GlorenWindow) => unknown>> = {
    'new-tab': (window) => (window.kind === 'popup' ? openNormal() : window.newTab()),
    'new-window': () => openNormal(),
    'new-private-window': () => openPrivate(),
    'close-tab': (window) => window.active && window.closeTab(window.active),
    'close-window': (window) => window.close(),
    'reopen-tab': (window) => window.reopenClosed(),
    'next-tab': (window) => window.cycle(1),
    'previous-tab': (window) => window.cycle(-1),
    'tab-1': (window) => window.activateAt(0),
    'tab-2': (window) => window.activateAt(1),
    'tab-3': (window) => window.activateAt(2),
    'tab-4': (window) => window.activateAt(3),
    'tab-5': (window) => window.activateAt(4),
    'tab-6': (window) => window.activateAt(5),
    'tab-7': (window) => window.activateAt(6),
    'tab-8': (window) => window.activateAt(7),
    'last-tab': (window) => window.activateAt(-1),
    'focus-address': (window) => window.focusAddress(),
    back: (window) => window.active?.goBack(),
    forward: (window) => window.active?.goForward(),
    reload: (window) => window.active?.reload(),
    'reload-fresh': (window) => window.active?.reload(true),
    stop: (window) => window.active?.stop(),
    find: (window) => window.openFind(),
    print: (window) => window.pageContents?.print(),
    'save-page': (window) => window.pageContents && savePage(window, window.pageContents),
    'zoom-in': (window) => window.active?.zoom('in'),
    'zoom-out': (window) => window.active?.zoom('out'),
    'zoom-reset': (window) => window.active?.zoom('reset'),
    'full-screen': ({ window }) => window.setFullScreen(!window.isFullScreen()),
    remember,
    recommend: (window) => void adviser.recommend(window),
    notebook: (window) => profileWindow(window).showInternal('notebook'),
    bookmarks: (window) => profileWindow(window).showInternal('bookmarks'),
    history: (window) => profileWindow(window).showInternal('history'),
    collection: (window) => profileWindow(window).showInternal('collection'),
    settings: (window) => profileWindow(window).showInternal('settings'),
    downloads: (window) => window.showInternal('downloads'),
    toolbox: (window) =>
      window.kind !== 'popup' && window.send({ kind: 'toggle-side', pane: 'toolbox' }),
    'notebook-pane': (window) =>
      window.kind === 'normal' && window.send({ kind: 'toggle-side', pane: 'notebook' }),
    'copy-address': (window) => {
      if (window.pageContents) clipboard.writeText(window.pageContents.getURL());
    },
    'view-source': (window) =>
      window.pageContents && window.openUrl(`view-source:${window.pageContents.getURL()}`),
    'developer-tools': (window) => window.pageContents?.toggleDevTools(),
  };
  function run(command: Command, window: GlorenWindow): void {
    commands[command](window);
  }

  setApplicationMenu((command) => {
    const window = front();
    if (window) run(command, window);
    // On a Mac the menu is there without a window.
    else if (command === 'new-private-window') openPrivate();
    else if (command.startsWith('new-')) openNormal();
  });
  const windowOfCard = (contents: WebContents) =>
    [...windows].find(({ cards }) => cards.has(contents)) ?? null;
  registerCardMethods({ windowOfCard, adviser });
  registerHostMethods({
    store,
    folder,
    space: profile,
    archive,
    search,
    keeper,
    pictures,
    checks,
    notebook,
    memory,
    gate,
    rulesFor,
    profileOf: (site, author) => profileOf(sites, site, author),
    openUrl: openInFront,
    windowOf: (contents) => [...windows].find(({ ui }) => ui.webContents === contents) ?? null,
    windowOfCard,
    adviser,
    run,
  });
  serveAssistant(assistant, () =>
    [...windows].filter(({ kind }) => kind === 'normal').map(({ ui }) => ui.webContents),
  );

  nativeTheme.on('updated', () => {
    for (const window of windows) window.themeChanged();
  });
  let wantedAgain = false;
  app.on('second-instance', () => {
    // Opened again while it still closes. The new copy has left already, so start another.
    if (quitting) {
      wantedAgain = true;
      return;
    }
    const window = front();
    if (!window) return void openNormal();
    if (window.window.isMinimized()) window.window.restore();
    window.window.focus();
  });
  app.on('activate', () => {
    if (windows.size === 0) openNormal();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // Pages may ask to stay, so closing takes a while. Then everything is written out.
  let done = false;
  app.on('before-quit', (event) => {
    if (done) return;
    event.preventDefault();
    if (quitting) return;
    saveNow();
    quitting = true;
    void (async () => {
      for (const window of [...windows]) {
        if (!(await window.close())) {
          quitting = false;
          wantedAgain = false;
          return;
        }
      }
      checks.stop();
      // What it does not learn of any more, it finds at the next start.
      await search.close();
      await notebook.close();
      await archive.close();
      await profile.flush().catch(() => {});
      await assistant.dispose().catch(() => {});
      store.close();
      done = true;
      if (wantedAgain) app.relaunch();
      app.quit();
    })();
  });

  const saved = store.getSettings().restoreTabs ? parseSavedWindows(store.getFact('windows')) : [];
  for (const window of saved) openWindow({ kind: 'normal', space: profile, saved: window });
  if (windows.size === 0) openNormal();

  checks.start();
  notebook.start();
  void archive
    .tidy()
    .catch((error: Error) => console.warn(`[versions] ${error.message}`))
    .then(() => {
      if (archive.size().versions > 0) search.start();
    });

  // Does nothing unless the person turned AI on.
  await assistant.start();
}

async function savePage(window: GlorenWindow, contents: WebContents): Promise<void> {
  const name = contents
    .getTitle()
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .trim();
  const { filePath } = await dialog.showSaveDialog(window.window, {
    title: 'Save page',
    defaultPath: join(app.getPath('downloads'), `${name.slice(0, 120) || 'page'}.html`),
    filters: [
      { name: 'Web page with its pictures', extensions: ['html'] },
      { name: 'Web page in one file', extensions: ['mhtml'] },
    ],
  });
  if (!filePath) return;
  await contents.savePage(filePath, filePath.endsWith('.mhtml') ? 'MHTML' : 'HTMLComplete');
}

function reloadOnRebuild({ window, ui }: GlorenWindow): void {
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(RENDERER_ROOT, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => ui.webContents.reload(), 200);
  });
  window.once('closed', () => {
    clearTimeout(timer);
    watcher.close();
  });
}

// The interface stays on its own page and opens nothing. Tabs have rules of their own.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    if (isTrustedRendererUrl(contents.getURL()) && !isTrustedRendererUrl(event.url)) {
      event.preventDefault();
    }
  });
  // A tab replaces this with its own as it is made.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

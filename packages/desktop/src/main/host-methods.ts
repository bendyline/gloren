import { randomUUID } from 'node:crypto';
import {
  type AiAccessKind,
  type AiAnswer,
  CARD_CHANNELS,
  CARD_REQUESTS,
  type Command,
  type GlorenHost,
  HOST_CHANNELS,
  HOST_REQUESTS,
  type HostMethod,
  NO_AI_ACCESS,
  NO_NOTEBOOK,
  type NotesFound,
  type PageText,
  type Suggestion,
  type VersionChanges,
  isWebUrl,
  originOf,
  pageAddress,
} from '@bendyline/gloren';
import { type WebContents, app, ipcMain, shell } from 'electron';
import type { z } from 'zod';
import { promptsFor, wishesOf } from './advice-prompt.ts';
import type { Adviser } from './adviser.ts';
import type { AiGate } from './ai-access.ts';
import { showCopy } from './copy-window.ts';
import type { EntryPictures } from './entry-pictures.ts';
import { type RulesFor, foundEntries } from './entry-rules.ts';
import { assertTrustedSender } from './ipc-authority.ts';
import { ownLanguages } from './language.ts';
import { showMainMenu, showSiteMenu, showTabMenu } from './menus.ts';
import { UNNAMED, personIn } from './note-names.ts';
import type { NotebookHost } from './notebook-host.ts';
import { BIN, addFolder, moveNotebook } from './notebook-place.ts';
import type { PageArchive } from './page-archive.ts';
import type { PageChecks } from './page-checks.ts';
import { pageInfo } from './page-info.ts';
import type { PageMemory } from './page-memory.ts';
import type { PageSearch } from './page-search.ts';
import { listEntries, pageText } from './page-text.ts';
import type { Space } from './space.ts';
import { type ProfileStore, archiveLimits } from './store.ts';
import { hostOf } from './tab.ts';
import type { VersionKeeper } from './version-keeper.ts';
import type { GlorenWindow } from './window.ts';

type Methods = {
  [Method in HostMethod]: (
    window: GlorenWindow,
    ...args: Parameters<GlorenHost[Method]>
  ) => ReturnType<GlorenHost[Method]> | Awaited<ReturnType<GlorenHost[Method]>>;
};

export interface HostContext {
  readonly store: ProfileStore;
  readonly folder: string;
  readonly space: Space;
  readonly archive: PageArchive;
  readonly search: PageSearch;
  readonly keeper: VersionKeeper;
  readonly pictures: EntryPictures;
  readonly checks: PageChecks;
  readonly notebook: NotebookHost;
  readonly memory: PageMemory;
  readonly gate: AiGate;
  readonly rulesFor: RulesFor;
  /** Somebody's own page on a site, if Gloren knows where that is. */
  readonly profileOf: (site: string, author: string) => string | null;
  /** Open an address in a window with the person's own sign-ins. */
  openUrl(url: string): void;
  windowOf(contents: WebContents): GlorenWindow | null;
  /** The window that has this as the page of a card. */
  windowOfCard(contents: WebContents): GlorenWindow | null;
  readonly adviser: Adviser;
  run(command: Command, window: GlorenWindow): void;
}

const NO_CHANGES: VersionChanges = { added: [], removed: [], changed: [] };
const NO_NOTES: NotesFound = {
  notes: [],
  total: 0,
  kinds: [],
  tags: [],
  sites: [],
  people: [],
  folders: [],
};

/** What the person is asked before AI may do more. */
const AI_QUESTIONS: Readonly<Record<AiAccessKind, readonly [question: string, detail: string]>> = {
  browsed: [
    'May AI look through your notebook and what you browsed?',
    'When you ask it something, it can then search your notebook, with all that you wrote in it and with the folders you added to it, and what Gloren keeps from pages you visited: their text, the posts, jobs and links on them, who you are there, and what changed. When it recommends what to do with posts, Gloren looks there for what fits them, also without a question from you on sites where you turned that on. What may go into drafts, you choose for each folder. Some of it you may only have seen because you were signed in. With a model on this computer, nothing leaves it. You can take this back at any time.',
  ],
  cloud: [
    'May models that do not run on this computer look through it, too?',
    'What such a model looks up, and what Gloren looks up for it to recommend something, is sent to the company that runs it: notes from your notebook and the folders you added to it, with what you wrote in them, and text, posts, jobs, links and changes from pages you visited, and your names there, also from those you only saw because you were signed in. You can take this back at any time, but not what was sent by then.',
  ],
};

const MEANING_QUESTION = [
  'Search the notebook by meaning, too?',
  'Then Gloren also finds notes that say the same in other words. For that, a small model reads all your notes, with those in the folders you added. It runs on this computer, in Gezel, so nothing you wrote leaves it, whichever model you chose for answers. Gezel downloads it once, about 130 MB. It understands English. Notes in other languages are still found by their words.',
] as const;

/** Handle every call the interface can make. Each is checked for sender and arguments first. */
export function registerHostMethods(context: HostContext): void {
  const { store, folder, space, archive, search, keeper, pictures, checks, gate, windowOf, run } =
    context;
  const { notebook, memory, adviser } = context;
  /** The person's own data is not for a private window. */
  const own = <T>(window: GlorenWindow, read: () => T, empty: T): T =>
    window.space.isPrivate ? empty : read();

  /** The page in front, if versions of it may be kept at all. */
  const pageOf = (window: GlorenWindow) => {
    const tab = window.active;
    const address = tab?.showsPage ? pageAddress(tab.webUrl) : null;
    return tab && address && window.kind === 'normal' ? { tab, address } : null;
  };
  const watches = (address?: string) =>
    archive.getWatches(address).map(({ failures: _, ...watch }) => ({
      ...watch,
      checking: checks.isChecking(watch.address),
      signedIn: store.checksSignedIn(originOf(watch.address) ?? ''),
    }));
  const forgetPage = async (window: GlorenWindow, address: string) => {
    pictures.forget();
    await archive.forget(address);
    window.dataChanged();
  };
  /** What changes the notebook. */
  const withNotebook = <T>(window: GlorenWindow, change: () => Promise<T>): Promise<T> => {
    if (window.space.isPrivate) throw new Error('A private window has no notebook.');
    return change();
  };
  const forAi = async <T extends object>(
    window: GlorenWindow,
    find: () => T | Promise<T>,
  ): Promise<AiAnswer<T & { keeping: boolean }>> => {
    if (window.space.isPrivate) throw new Error('A private window has no AI.');
    const found = gate.missing() ? null : await find();
    // Another model may have been chosen meanwhile.
    const missing = gate.missing();
    if (missing || !found) return { kind: 'refused', missing: missing ?? 'browsed' };
    return { kind: 'found', ...found, keeping: store.getSettings().keepVersions };
  };
  /** A check that runs meanwhile begins again, as the other one. */
  const useSignIn = (origin: string, allowed: boolean) => {
    store.setSignedInChecks(origin, allowed);
    checks.leave(origin);
  };

  const methods: Methods = {
    getAppInfo: () => ({
      version: app.getVersion(),
      chromium: process.versions.chrome ?? '',
      userAgent: app.userAgentFallback,
      profileFolder: folder,
      languages: ownLanguages(app.getPreferredSystemLanguages()),
    }),
    getWindow: (window) => window.state(),
    run: (window, command) => run(command, window),

    setInsets: (window, insets) => window.setInsets(insets),
    setOverlay: (window, raised) => window.setOverlay(raised),
    focusPage: (window) => window.focusPage(),

    newTab: (window) => void window.newTab(),
    closeTab: async (window, id) => {
      const tab = window.tab(id);
      if (tab) await window.closeTab(tab);
    },
    activateTab: (window, id) => {
      const tab = window.tab(id);
      if (tab) window.activate(tab);
    },
    moveTab: (window, id, index) => {
      const tab = window.tab(id);
      if (tab) window.move(tab, index);
    },
    setPinned: (window, id, pinned) => {
      const tab = window.tab(id);
      if (tab) window.setPinned(tab, pinned);
    },
    goToPin: (window, id) => {
      const tab = window.tab(id);
      if (tab) window.goToPin(tab);
    },
    setMuted: (window, id, muted) => window.tab(id)?.setMuted(muted),

    go: (window, text, where) => window.go(text, where),
    goBack: (window) => window.active?.goBack(),
    goForward: (window) => window.active?.goForward(),
    reload: (window) => window.active?.reload(),
    stop: (window) => window.active?.stop(),
    continueAnyway: (window) => window.active?.continueAnyway(),
    answerRequest: (window, tabId, requestId, answer) =>
      window.tab(tabId)?.answer(requestId, answer),

    suggest: (window, text) => {
      const words = text.toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length === 0) return [];
      const open = window.tabs
        .filter((tab) => tab !== window.active && isWebUrl(tab.webUrl))
        .map((tab): Suggestion => {
          const { url, title, icon, id } = tab.state();
          return { kind: 'open-tab', url, title, icon, tabId: id };
        })
        .filter(({ url, title }) =>
          words.every((word) => `${url} ${title}`.toLowerCase().includes(word)),
        )
        .slice(0, 2);
      const urls = new Set(open.map(({ url }) => url));
      const known = own(window, () => store.suggest(text), []);
      return [...known.filter(({ url }) => !urls.has(url)), ...open].slice(0, 7);
    },
    find: (window, text, forward, again) => window.find(text, forward, again),
    closeFind: (window) => window.closeFind(),

    showMainMenu: (window, left, right, y) =>
      showMainMenu(window, (command) => run(command, window), { left, right, y }),
    showSiteMenu: (window, x, y) => showSiteMenu(window, x, y),
    showTabMenu: (window, id, x, y) => {
      const tab = window.tab(id);
      if (tab) showTabMenu(window, tab, (command) => run(command, window), x, y);
    },

    getBookmarks: (window) => own(window, () => store.getBookmarks(), []),
    getHistory: (window, search, before) => own(window, () => store.getHistory(search, before), []),
    removeHistory: (window, url) => {
      store.removeHistory(url);
      const address = pageAddress(url);
      window.dataChanged();
      if (address) return forgetPage(window, address);
    },
    getFrequent: (window) => own(window, () => store.getFrequent(), []),
    getDownloads: (window) => window.space.downloads.list(),
    actOnDownload: (window, id, action) => window.space.downloads.act(id, action),

    getSettings: () => store.getSettings(),
    changeSettings: (window, changes) => {
      const before = store.getSettings();
      const settings = store.changeSettings(changes);
      if ('versionsPerPage' in changes || 'versionsDisk' in changes) {
        void archive.setLimits(archiveLimits(settings)).then(() => window.dataChanged());
      }
      if ('keepVersions' in changes) {
        if (window.active) window.arrived(window.active);
        window.dataChanged();
      }
      if ('entryPictures' in changes || 'developerTools' in changes) window.dataChanged();
      const isOther = wishesOf(settings) !== wishesOf(before);
      const decides = ['adviceFocus', 'adviceOwnLanguages'];
      if (isOther || decides.some((name) => name in changes)) adviser.startOver();
      if (Object.keys(changes).some((name) => name.startsWith('advice'))) window.dataChanged();
      return settings;
    },
    getDecisions: () => store.getDecisions(),
    forgetDecision: (window, origin, permission) => {
      store.forgetDecision(origin, permission);
      window.dataChanged();
    },
    clearData: async (window, what) => {
      if (what.includes('cookies') || what.includes('permissions')) checks.leave();
      await space.clear(what);
      if (what.includes('history')) {
        pictures.forget();
        adviser.forget();
        await archive.clear();
      }
      window.dataChanged();
    },

    getPageInfo: async (window) => {
      const tab = window.active;
      return tab?.showsPage && tab.contents ? pageInfo(tab.contents, window.space) : null;
    },
    decide: (window, permission, decision) => {
      const origin = originOf(window.active?.webUrl ?? '');
      if (!origin) return;
      window.space.decide(origin, permission, decision);
      window.dataChanged();
    },
    clearSite: (window) => window.clearSite(),

    getPageVersions: (window) => {
      const page = pageOf(window);
      if (!page) return null;
      const { tab, address } = page;
      return {
        address,
        keeping: keeper.keeping(tab),
        rule: store.getKeepRule(originOf(address) ?? ''),
        versions: archive.versionsOf(address),
        watch: watches(address)[0] ?? null,
        entries: keeper.entries(tab),
      };
    },
    getVersionChanges: (window, id) =>
      own(window, () => archive.changesOf(id), Promise.resolve(NO_CHANGES)),
    openVersion: (window, id) => {
      const copy = window.space.isPrivate ? null : archive.copyOf(id);
      if (!copy) throw new Error('Only the text of this version is left.');
      showCopy(id, copy, context.openUrl);
    },
    setKeepRule: (window, rule) => {
      const page = pageOf(window);
      const origin = originOf(page?.address ?? '');
      if (!page || !origin) return;
      store.setKeepRule(origin, rule);
      // What only the person can see there is the last thing to keep then.
      if (rule === 'never') useSignIn(origin, false);
      window.arrived(page.tab);
      window.dataChanged();
    },
    forgetVersions: async (window) => {
      const page = pageOf(window);
      if (!page) return;
      const sure = await window.confirm(
        'Delete all versions of this page?',
        'This also deletes the posts, jobs and links that Gloren found only there, and Gloren stops checking the page. It stays in your history.',
        'Delete',
      );
      if (sure) await forgetPage(window, page.address);
    },
    watchPage: (window, watch) => {
      const page = pageOf(window);
      if (!page) return;
      const isNew = archive.getWatches(page.address).length === 0;
      if (watch) archive.watch(page.address, page.tab.title, watch.every, watch.notify);
      else archive.stopWatching(page.address);
      // Later checks are compared with this one, not with what a person who is signed in sees.
      if (watch && isNew) void checks.check(page.address);
      window.dataChanged();
    },
    setSignedInChecks: async (window, allowed) => {
      const page = pageOf(window);
      const origin = originOf(page?.address ?? '');
      if (!page || !origin) return;
      const sure =
        !allowed ||
        (await window.confirm(
          `Check pages of ${hostOf(origin)} with your sign-in?`,
          'Gloren then opens the pages you asked it to check as you, in the background. For the site, these are your own visits: messages may count as read, and some sites do not allow automatic visits. What Gloren finds is kept on this computer. You can take this back at any time.',
          'Allow',
        ));
      if (!sure) return;
      useSignIn(origin, allowed);
      if (archive.getWatches(page.address).length > 0) void checks.check(page.address);
      window.dataChanged();
    },
    getSiteRules: (window) => own(window, () => store.getSiteRules(), []),
    forgetSiteRule: (window, origin, rule) => {
      if (rule === 'signed-in') useSignIn(origin, false);
      else if (rule === 'advice' || rule === 'advice-cloud')
        store.setAdviceRule(origin, rule, false);
      else if (store.getLikesRule(origin) === rule) store.setLikesRule(origin, null);
      else if (store.getKeepRule(origin) === rule) store.setKeepRule(origin, null);
      window.dataChanged();
    },
    checkPage: (window, address) => own(window, () => void checks.check(address), undefined),
    getWatches: (window) => own(window, () => watches(), []),
    stopWatching: (window, address) => {
      own(window, () => archive.stopWatching(address), undefined);
      window.dataChanged();
    },
    getVersionsSize: (window) =>
      own(window, () => archive.size(), { pages: 0, versions: 0, entries: 0, bytes: 0 }),
    getEntries: (window, query) => own(window, () => archive.findEntries(query), []),
    forgetEntry: (window, id) => {
      own(window, () => archive.forgetEntry(id), undefined);
      window.dataChanged();
    },
    getAccounts: (window) => own(window, () => archive.getAccounts(), []),
    forgetAccount: (window, site, name) => {
      own(window, () => archive.forgetAccount(site, name), undefined);
      window.dataChanged();
    },
    getEntryPicture: (window, id, version, size) =>
      own(window, () => pictures.get(id, version, size), Promise.resolve(null)),
    showVersionsFolder: async () => {
      const problem = await shell.openPath(archive.folder);
      if (problem) throw new Error(problem);
    },

    getNotebook: (window) => own(window, () => notebook.state, NO_NOTEBOOK),
    findNotes: (window, query) =>
      own(window, () => notebook.find(query), Promise.resolve(NO_NOTES)),
    getNote: (window, id) => own(window, () => notebook.get(id), Promise.resolve(null)),
    getPageNote: (window) => {
      const tab = window.active;
      return tab && !window.space.isPrivate ? memory.noteOf(tab) : null;
    },
    savePageText: (window) =>
      withNotebook(window, async () => {
        const page = pageOf(window);
        if (page) await memory.saveText(page.tab);
      }),
    addNote: (window, folder) =>
      withNotebook(window, async () => {
        if (folder !== null) return (await notebook.begin(folder)).id;
        const id = `note/${randomUUID()}`;
        const note = { id, kind: 'note', title: UNNAMED, createdAt: Date.now() } as const;
        return (await notebook.keep(note, null, [])).id;
      }),
    changeNote: (window, id, version, { title, ownText: own, tags }) =>
      withNotebook(window, async () => {
        const changed = await notebook.edit(id, version, { title, own, tags });
        if (!changed) throw new Error('This note is not there any more.');
        return changed;
      }),
    removeNote: (window, id) =>
      withNotebook(window, async () => {
        const removal = await notebook.removal(id);
        const isSure =
          !removal?.hasWords ||
          (await window.confirm(
            `Remove “${removal.title}” from the notebook?`,
            `What you wrote in it goes, too. You find the file in the ${BIN}.${
              removal.isElsewhere ? ' It also goes from the folder that you added.' : ''
            }`,
            'Remove',
          ));
        if (!isSure) return false;
        memory.forget(id);
        if (removal) await notebook.remove(removal);
        const bookmark = store.getBookmarks().find(({ note }) => note === id);
        if (bookmark) store.removeBookmark(bookmark.url);
        window.dataChanged();
        window.changed();
        return true;
      }),
    getProfilePage: (_window, person) => {
      const who = personIn(person);
      return who && context.profileOf(who.site, who.author);
    },
    getNotePicture: (window, id, name) =>
      own(window, () => notebook.picture(id, name), Promise.resolve(null)),
    showNoteFile: (window, id) =>
      withNotebook(window, async () => {
        const path = await notebook.pathOf(id);
        if (!path)
          throw new Error('It is not there. A notebook gets its folder with its first note.');
        if (id !== null) return shell.showItemInFolder(path);
        const problem = await shell.openPath(path);
        if (problem) throw new Error(problem);
      }),
    moveNotebook: (window) =>
      withNotebook(window, async () => {
        await moveNotebook(window, notebook);
        return notebook.state;
      }),
    addNoteFolder: (window) =>
      withNotebook(window, async () => {
        const id = await addFolder(window, notebook);
        // What it recommended was without the folder.
        if (id) adviser.startOver();
        return id;
      }),
    removeNoteFolder: (window, id) =>
      withNotebook(window, async () => {
        await notebook.removeFolder(id);
        adviser.startOver();
      }),
    showNoteFolder: (window, id) =>
      withNotebook(window, async () => {
        const path = await notebook.folderPath(id);
        if (!path) throw new Error('This folder is not there now.');
        const problem = await shell.openPath(path);
        if (problem) throw new Error(problem);
      }),
    useMeaning: (window, on) =>
      withNotebook(window, async () => {
        const isNew = on && !notebook.state.meaning.isOn;
        if (isNew && !(await window.confirm(...MEANING_QUESTION, 'Turn it on'))) return;
        notebook.useMeaning(on);
      }),
    useInDrafts: (window, folder, allowed) =>
      withNotebook(window, async () => {
        await notebook.useInDrafts(folder, allowed);
        adviser.showAgain();
      }),

    readPage: async (window, offset, length): Promise<PageText> => {
      const tab = window.active;
      if (window.space.isPrivate) throw new Error('The assistant does not read private windows.');
      if (!tab?.showsPage || !tab.contents || !originOf(tab.webUrl)) {
        throw new Error('No web page is open in the active tab.');
      }
      const { url, title } = tab.state();
      const rule = offset === 0 ? context.rulesFor(tab.webUrl).entries : null;
      const [text, read] = await Promise.all([
        pageText(tab.contents),
        rule && listEntries(tab.contents, rule),
      ]);
      const found = foundEntries(read, rule);
      const end = offset + length;
      return {
        url,
        title,
        text: text.slice(offset, end),
        nextOffset: end < text.length ? end : null,
        list: found && { kind: found.kind, entries: found.entries.map(({ fields }) => fields) },
      };
    },
    getAiAccess: (window) => own(window, () => gate.access, NO_AI_ACCESS),
    allowAi: async (window, what, allowed) => {
      if (window.space.isPrivate) return NO_AI_ACCESS;
      const [question, detail] = AI_QUESTIONS[what];
      if (allowed && !gate.access[what] && !(await window.confirm(question, detail, 'Allow'))) {
        return gate.access;
      }
      gate.allow(what, allowed);
      // What it recommended was without the notebook, or with it.
      adviser.startOver();
      window.dataChanged();
      return gate.access;
    },
    findEntriesForAi: (window, query) => forAi(window, () => archive.lookUpEntries(query)),
    findChangesForAi: (window, query) => forAi(window, () => archive.lookUpChanges(query)),
    searchPagesForAi: (window, query) => forAi(window, () => search.find(query)),
    searchNotebookForAi: (window, query) => forAi(window, () => notebook.lookUp(query)),

    getAdvice: (window) => adviser.state(window),
    pressAdvice: (window, card, press) => adviser.press(window, card, press),
    showAdvice: (window, shown) => adviser.setShown(window, shown),
    followAdvice: (window, follows) => adviser.setFollows(window, follows),
    getPrompts: () => promptsFor(store.getSettings()),
    getSetAside: (window) =>
      own(window, () => store.getSetAside().map(({ entry: _entry, ...one }) => one), []),
    removeSetAside: (window, id) => {
      own(window, () => store.removeSetAside(id), undefined);
      window.dataChanged();
    },
    keepSetAside: (window, id) => withNotebook(window, () => adviser.keepSetAside(id)),
  };

  for (const [method, channel] of Object.entries(HOST_CHANNELS) as [HostMethod, string][]) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      assertTrustedSender(event);
      const window = windowOf(event.sender);
      const parsed = HOST_REQUESTS[method].safeParse(args);
      if (!window || !parsed.success) throw new Error('Refused a malformed IPC call');
      try {
        const run = methods[method] as (...args: unknown[]) => unknown;
        return { ok: true, value: await run(window, ...parsed.data) };
      } catch (error) {
        return { ok: false, message: (error as Error).message };
      }
    });
  }
}

/** Handle what a card can call, which is all that its page reaches. It is checked in the same way. */
export function registerCardMethods({
  windowOfCard,
  adviser,
}: Pick<HostContext, 'windowOfCard' | 'adviser'>): void {
  const handle = <Call extends keyof typeof CARD_REQUESTS>(
    call: Call,
    run: (
      window: GlorenWindow,
      card: WebContents,
      ...args: z.infer<(typeof CARD_REQUESTS)[Call]>
    ) => unknown,
  ) =>
    ipcMain.handle(CARD_CHANNELS[call], async (event, ...args: unknown[]) => {
      assertTrustedSender(event);
      const window = windowOfCard(event.sender);
      const parsed = CARD_REQUESTS[call].safeParse(args);
      if (!window || !parsed.success) throw new Error('Refused a malformed IPC call');
      await run(window, event.sender, ...(parsed.data as z.infer<(typeof CARD_REQUESTS)[Call]>));
    });
  handle('ready', (window, card) => window.cards.ready(card));
  handle('sized', (window, card, height) => window.cards.sized(card, height));
  handle('press', (window, contents, press) => {
    const card = window.cards.cardOf(contents);
    return card && adviser.press(window, card, press);
  });
}

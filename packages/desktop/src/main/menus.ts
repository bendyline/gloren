import {
  CONNECTION_NAMES,
  type Command,
  PERMISSION_NAMES,
  type SitePermission,
  isWebUrl,
  originOf,
  searchUrl,
} from '@bendyline/gloren';
import {
  type BaseWindow,
  Menu,
  type MenuItemConstructorOptions,
  clipboard,
  screen,
} from 'electron';
import { type Tab, hostOf } from './tab.ts';
import type { GlorenWindow } from './window.ts';

type Item = MenuItemConstructorOptions;
type Run = (command: Command) => void;
const LINE: Item = { type: 'separator' };
const isMac = process.platform === 'darwin';

const item = (run: Run, label: string, command: Command, accelerator?: string): Item => ({
  label,
  click: () => run(command),
  ...(accelerator ? { accelerator } : {}),
});

/** The same shortcut twice, as in Ctrl+= and Ctrl+Plus. */
const hidden = (run: Run, command: Command, accelerator: string): Item => ({
  ...item(run, command, command, accelerator),
  visible: false,
  acceleratorWorksWhenHidden: true,
});

/** The menu bar on a Mac. Elsewhere it is not shown, and only its shortcuts count. */
export function setApplicationMenu(run: Run): void {
  const tabs = ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((n) =>
    hidden(run, `tab-${n}`, `CmdOrCtrl+${n}`),
  );
  const template: Item[] = [
    ...(isMac
      ? [
          {
            label: 'Gloren',
            submenu: [
              { role: 'about' },
              LINE,
              item(run, 'Settings…', 'settings', 'Cmd+,'),
              LINE,
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              LINE,
              { role: 'quit' },
            ],
          } satisfies Item,
        ]
      : []),
    {
      label: 'File',
      submenu: [
        item(run, 'New tab', 'new-tab', 'CmdOrCtrl+T'),
        item(run, 'New window', 'new-window', 'CmdOrCtrl+N'),
        item(run, 'New private window', 'new-private-window', 'CmdOrCtrl+Shift+N'),
        item(run, 'Reopen closed tab', 'reopen-tab', 'CmdOrCtrl+Shift+T'),
        LINE,
        item(run, 'Open address…', 'focus-address', 'CmdOrCtrl+L'),
        hidden(run, 'focus-address', 'Alt+D'),
        hidden(run, 'focus-address', 'F6'),
        LINE,
        item(run, 'Save page as…', 'save-page', 'CmdOrCtrl+S'),
        item(run, 'Print…', 'print', 'CmdOrCtrl+P'),
        LINE,
        item(run, 'Close tab', 'close-tab', 'CmdOrCtrl+W'),
        item(run, 'Close window', 'close-window', 'CmdOrCtrl+Shift+W'),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        LINE,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
        LINE,
        item(run, 'Find in page…', 'find', 'CmdOrCtrl+F'),
      ],
    },
    {
      label: 'View',
      submenu: [
        item(run, 'Reload', 'reload', 'CmdOrCtrl+R'),
        hidden(run, 'reload', 'F5'),
        item(run, 'Reload without cache', 'reload-fresh', 'CmdOrCtrl+Shift+R'),
        hidden(run, 'reload-fresh', 'CmdOrCtrl+F5'),
        LINE,
        item(run, 'Zoom in', 'zoom-in', 'CmdOrCtrl+Plus'),
        hidden(run, 'zoom-in', 'CmdOrCtrl+='),
        item(run, 'Zoom out', 'zoom-out', 'CmdOrCtrl+-'),
        item(run, 'Actual size', 'zoom-reset', 'CmdOrCtrl+0'),
        LINE,
        item(run, 'Full screen', 'full-screen', isMac ? 'Ctrl+Cmd+F' : 'F11'),
        item(run, 'Toolbox', 'toolbox', 'CmdOrCtrl+Shift+A'),
        item(run, 'Recommend what to do with posts', 'recommend', 'CmdOrCtrl+Shift+E'),
        LINE,
        item(run, 'View source', 'view-source', isMac ? 'Cmd+Alt+U' : 'Ctrl+U'),
        item(run, 'Developer tools', 'developer-tools', isMac ? 'Cmd+Alt+I' : 'Ctrl+Shift+I'),
        hidden(run, 'developer-tools', 'F12'),
      ],
    },
    {
      label: 'History',
      submenu: [
        item(run, 'Back', 'back', isMac ? 'Cmd+[' : 'Alt+Left'),
        item(run, 'Forward', 'forward', isMac ? 'Cmd+]' : 'Alt+Right'),
        LINE,
        item(run, 'Show history', 'history', isMac ? 'Cmd+Y' : 'Ctrl+H'),
        item(run, 'Collection', 'collection'),
        item(run, 'Downloads', 'downloads', isMac ? 'Cmd+Alt+L' : 'Ctrl+J'),
      ],
    },
    {
      label: 'Notebook',
      submenu: [
        item(run, 'Remember this page', 'remember', 'CmdOrCtrl+D'),
        LINE,
        item(run, 'Show beside the page', 'notebook-pane', 'CmdOrCtrl+Shift+Y'),
        item(run, 'Show notebook', 'notebook', 'CmdOrCtrl+Shift+K'),
        item(run, 'Show bookmarks', 'bookmarks', 'CmdOrCtrl+Shift+O'),
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        item(run, 'Next tab', 'next-tab'),
        item(run, 'Previous tab', 'previous-tab'),
        ...tabs,
        hidden(run, 'last-tab', 'CmdOrCtrl+9'),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** The main menu takes 224 pixels on Windows. Electron does not tell, and other fonts take more. */
const MAIN_MENU_ROOM = 240;

/** The last button of the toolbar. Shortcuts are only shown here; the menu bar has them. */
export function showMainMenu(
  window: GlorenWindow,
  run: Run,
  { left, right, y }: { left: number; right: number; y: number },
): void {
  // A menu that would leave the screen is turned over, and ends where it was to start. So from the
  // left edge of the button it would lie beside it, and from the right edge it lies below.
  const content = window.window.getContentBounds();
  const start = { x: Math.round(content.x + left), y: Math.round(content.y + y) };
  const { workArea } = screen.getDisplayNearestPoint(start);
  const fits = start.x + MAIN_MENU_ROOM <= workArea.x + workArea.width;
  const x = fits ? left : right;
  const shown = (label: string, command: Command, accelerator?: string): Item => ({
    ...item(run, label, command, accelerator),
    registerAccelerator: false,
  });
  const zoom = Math.round((window.active?.state().zoom ?? 1) * 100);
  popup(window, x, y, [
    shown('New tab', 'new-tab', 'CmdOrCtrl+T'),
    shown('New window', 'new-window', 'CmdOrCtrl+N'),
    shown('New private window', 'new-private-window', 'CmdOrCtrl+Shift+N'),
    shown('Reopen closed tab', 'reopen-tab', 'CmdOrCtrl+Shift+T'),
    LINE,
    ...(window.space.isPrivate
      ? []
      : [
          shown('History', 'history', isMac ? 'Cmd+Y' : 'Ctrl+H'),
          shown('Collection', 'collection'),
          shown('Notebook', 'notebook', 'CmdOrCtrl+Shift+K'),
          shown('Bookmarks', 'bookmarks', 'CmdOrCtrl+Shift+O'),
        ]),
    shown('Downloads', 'downloads', isMac ? 'Cmd+Alt+L' : 'Ctrl+J'),
    LINE,
    {
      label: `Zoom (${zoom}%)`,
      submenu: [
        shown('Zoom in', 'zoom-in', 'CmdOrCtrl+Plus'),
        shown('Zoom out', 'zoom-out', 'CmdOrCtrl+-'),
        shown('Actual size', 'zoom-reset', 'CmdOrCtrl+0'),
      ],
    },
    shown('Find in page…', 'find', 'CmdOrCtrl+F'),
    shown('Print…', 'print', 'CmdOrCtrl+P'),
    shown('Save page as…', 'save-page', 'CmdOrCtrl+S'),
    shown('Full screen', 'full-screen', isMac ? 'Ctrl+Cmd+F' : 'F11'),
    {
      label: 'For developers',
      submenu: [
        shown('View source', 'view-source', isMac ? 'Cmd+Alt+U' : 'Ctrl+U'),
        shown('Developer tools', 'developer-tools', isMac ? 'Cmd+Alt+I' : 'Ctrl+Shift+I'),
      ],
    },
    ...(window.space.isPrivate ? [] : [LINE, shown('Settings', 'settings')]),
  ]);
}

function popup(window: GlorenWindow, x: number, y: number, items: Item[]): void {
  Menu.buildFromTemplate(items).popup({
    window: window.window,
    x: Math.round(x),
    y: Math.round(y),
  });
}

export function showTabMenu(window: GlorenWindow, tab: Tab, run: Run, x: number, y: number): void {
  const { muted } = tab.state();
  // To close many at once spares the pinned ones, as in other browsers.
  const others = window.tabs.filter((other) => other !== tab && !other.pinned);
  const after = window.tabs.slice(window.tabs.indexOf(tab) + 1).filter(({ pinned }) => !pinned);
  const close = async (tabs: readonly Tab[]) => {
    for (const one of tabs) await window.closeTab(one);
  };
  popup(window, x, y, [
    item(run, 'New tab', 'new-tab'),
    LINE,
    { label: 'Reload', enabled: tab.internal === null, click: () => tab.reload() },
    {
      label: 'Duplicate',
      enabled: isWebUrl(tab.webUrl),
      click: () => window.openUrl(tab.webUrl, { after: tab }),
    },
    {
      label: tab.pinned ? 'Unpin' : 'Pin',
      click: () => window.setPinned(tab, !tab.pinned),
    },
    {
      label: muted ? 'Unmute' : 'Mute',
      enabled: tab.contents !== null,
      click: () => tab.setMuted(!muted),
    },
    LINE,
    { label: 'Close', click: () => void close([tab]) },
    { label: 'Close others', enabled: others.length > 0, click: () => void close(others) },
    {
      label: 'Close those below',
      enabled: after.length > 0,
      click: () => void close(after),
    },
    LINE,
    item(run, 'Reopen closed tab', 'reopen-tab'),
  ]);
}

/** What is known about the site, behind the label at the start of the address bar. */
export function showSiteMenu(window: GlorenWindow, x: number, y: number): void {
  const tab = window.active;
  const url = tab?.webUrl ?? '';
  const origin = originOf(url);
  if (!tab || !origin) return;
  const { security } = tab.state();
  const { space } = window;
  const decide = (permission: SitePermission, decision: 'allow' | 'block' | null) => {
    space.decide(origin, permission, decision);
    window.dataChanged();
  };
  popup(window, x, y, [
    { label: hostOf(url), enabled: false },
    {
      enabled: false,
      label: CONNECTION_NAMES[security],
    },
    LINE,
    ...space.decisions(origin).map(
      ({ permission, decision }): Item => ({
        label: PERMISSION_NAMES[permission],
        submenu: [
          {
            label: 'Allow',
            type: 'radio',
            checked: decision === 'allow',
            click: () => decide(permission, 'allow'),
          },
          {
            label: 'Block',
            type: 'radio',
            checked: decision === 'block',
            click: () => decide(permission, 'block'),
          },
          LINE,
          { label: 'Ask again next time', click: () => decide(permission, null) },
        ],
      }),
    ),
    LINE,
    {
      label: 'Delete what this site keeps here…',
      click: () => void window.clearSite(),
    },
  ]);
}

export function showEditMenu(window: BaseWindow): void {
  Menu.buildFromTemplate([
    { role: 'cut' },
    { role: 'copy' },
    { role: 'paste' },
    LINE,
    { role: 'selectAll' },
  ]).popup({ window });
}

export function showContextMenu(
  window: GlorenWindow,
  tab: Tab,
  params: Electron.ContextMenuParams,
  run: Run,
): void {
  const { contents } = tab;
  if (!contents) return;
  const { linkURL, srcURL, mediaType, selectionText, isEditable, editFlags } = params;
  const groups: Item[][] = [];
  const words = selectionText.trim();

  if (params.misspelledWord) {
    groups.push([
      ...params.dictionarySuggestions.map((word) => ({
        label: word,
        click: () => contents.replaceMisspelling(word),
      })),
      {
        label: 'Add to dictionary',
        click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      },
    ]);
  }
  if (isWebUrl(linkURL)) {
    groups.push([
      {
        label: 'Open link in new tab',
        click: () => window.openUrl(linkURL, { background: true, after: tab }),
      },
      { label: 'Copy link address', click: () => clipboard.writeText(linkURL) },
      { label: 'Save link as…', click: () => contents.downloadURL(linkURL) },
    ]);
  }
  if (mediaType === 'image' && params.hasImageContents) {
    groups.push([
      ...(isWebUrl(srcURL)
        ? [
            {
              label: 'Open image in new tab',
              click: () => window.openUrl(srcURL, { background: true, after: tab }),
            },
          ]
        : []),
      { label: 'Save image', click: () => contents.downloadURL(srcURL) },
      { label: 'Copy image', click: () => contents.copyImageAt(params.x, params.y) },
    ]);
  }
  if (isEditable) {
    groups.push([
      { role: 'undo', enabled: editFlags.canUndo },
      { role: 'redo', enabled: editFlags.canRedo },
      LINE,
      { role: 'cut', enabled: editFlags.canCut },
      { role: 'copy', enabled: editFlags.canCopy },
      { role: 'paste', enabled: editFlags.canPaste },
      { role: 'selectAll' },
    ]);
  } else if (words) {
    const shown = words.length > 30 ? `${words.slice(0, 30)}…` : words;
    const engine = window.space.store?.getSettings().searchEngine ?? 'duckduckgo';
    groups.push([
      { role: 'copy' },
      {
        label: `Search for “${shown.replace(/&/g, '&&')}”`,
        click: () => window.openUrl(searchUrl(engine, words.slice(0, 2000)), { after: tab }),
      },
    ]);
  }
  if (groups.length === 0) {
    const { canGoBack, canGoForward } = tab.state();
    groups.push([
      { label: 'Back', enabled: canGoBack, click: () => tab.goBack() },
      { label: 'Forward', enabled: canGoForward, click: () => tab.goForward() },
      { label: 'Reload', click: () => tab.reload() },
      LINE,
      item(run, 'Save page as…', 'save-page'),
      item(run, 'Print…', 'print'),
      item(run, 'View source', 'view-source'),
    ]);
  }
  groups.push([{ label: 'Inspect', click: () => contents.inspectElement(params.x, params.y) }]);
  Menu.buildFromTemplate(
    groups.flatMap((group, index) => (index === 0 ? group : [LINE, ...group])),
  ).popup({ window: window.window, ...(params.frame ? { frame: params.frame } : {}) });
}

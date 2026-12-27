import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { type Download, type DownloadAction, originOf } from '@bendyline/gloren';
import { type DownloadItem, type Session, type WebContents, app, dialog, shell } from 'electron';
import { type ProfileStore, newId } from './store.ts';

/** Files that run when opened, so opening one from a list needs a second look. */
const PROGRAMS = new Set(
  (
    '.exe .msi .msix .msixbundle .appx .appinstaller .bat .cmd .com .scr .pif .ps1 .psm1 .vbs .vbe ' +
    '.js .jse .wsf .wsh .hta .cpl .jar .reg .lnk .url .iso .img .vhd .vhdx .dmg .pkg .app .command ' +
    '.sh .run .deb .rpm .appimage .desktop .py .chm .xll .application'
  ).split(' '),
);

export const isProgram = (name: string): boolean => PROGRAMS.has(extname(name).toLowerCase());

/** `report.pdf`, or `report (1).pdf` when that is taken. */
export function freePath(folder: string, name: string, taken: (path: string) => boolean): string {
  const extension = extname(name);
  const stem = basename(name, extension);
  let path = join(folder, name);
  for (let count = 1; taken(path); count += 1)
    path = join(folder, `${stem} (${count})${extension}`);
  return path;
}

interface Entry {
  download: Download;
  readonly path: string;
  item: DownloadItem | null;
}

export class Downloads {
  readonly #entries = new Map<string, Entry>();
  readonly #store: ProfileStore | null;
  onChange: () => void = () => {};
  /** A page that only started a download has nothing to show. */
  onStart: (contents: WebContents) => void = () => {};

  constructor(
    session: Session,
    store: ProfileStore | null,
    refuses: (contents: WebContents) => boolean = () => false,
  ) {
    this.#store = store;
    for (const { download, path } of store?.getDownloads() ?? []) {
      // One that ran when Gloren closed cannot go on.
      const state = ['running', 'paused'].includes(download.state) ? 'failed' : download.state;
      this.#entries.set(download.id, { download: { ...download, state }, path, item: null });
    }
    // Electron's types leave out that there may be no page.
    session.on('will-download', (event, item, contents: WebContents | null) => {
      // One whose page is gone already comes from a page that Gloren checked by itself.
      if (!contents || refuses(contents)) return event.preventDefault();
      this.#start(item);
      if (!contents.isDestroyed()) this.onStart(contents);
    });
  }

  list(): Download[] {
    return [...this.#entries.values()]
      .map(({ download }) => download)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  get running(): number {
    return this.list().filter(({ state }) => state === 'running').length;
  }

  #start(item: DownloadItem): void {
    const paths = new Set([...this.#entries.values()].map(({ path }) => path));
    const path = freePath(
      app.getPath('downloads'),
      item.getFilename() || 'download',
      (candidate) => existsSync(candidate) || paths.has(candidate),
    );
    // Set at once, or Electron asks where to save it.
    item.setSavePath(path);
    const id = newId();
    const entry: Entry = {
      download: {
        id,
        name: basename(path),
        origin: originOf(item.getURL()),
        state: 'running',
        receivedBytes: 0,
        totalBytes: item.getTotalBytes(),
        startedAt: Date.now(),
      },
      path,
      item,
    };
    this.#entries.set(id, entry);
    const update = (state: Download['state']) => {
      entry.download = {
        ...entry.download,
        state,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
      };
      this.onChange();
    };
    item.on('updated', (_event, state) =>
      update(state === 'interrupted' ? 'failed' : item.isPaused() ? 'paused' : 'running'),
    );
    item.once('done', (_event, state) => {
      update(state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed');
      entry.item = null;
      this.#store?.saveDownload(entry.download, path);
    });
    this.#store?.saveDownload(entry.download, path);
    this.onChange();
  }

  async act(id: string, action: DownloadAction): Promise<void> {
    const entry = this.#entries.get(id);
    if (!entry) return;
    const { item, path, download } = entry;
    if (action === 'pause') item?.pause();
    if (action === 'resume') item?.resume();
    if (action === 'cancel') item?.cancel();
    if (action === 'forget' && !item) {
      this.#entries.delete(id);
      this.#store?.removeDownload(id);
    }
    if ((action === 'open' || action === 'show') && !existsSync(path)) {
      throw new Error('This file was moved or deleted.');
    }
    if (action === 'show') shell.showItemInFolder(path);
    if (action === 'open' && download.state === 'done' && (await confirmOpening(download))) {
      const problem = await shell.openPath(path);
      if (problem) throw new Error(problem);
    }
    this.onChange();
  }

  forgetFinished(): void {
    for (const [id, { item }] of this.#entries) if (!item) this.#entries.delete(id);
    this.#store?.clear('downloads');
    this.onChange();
  }

  cancelAll(): void {
    for (const { item } of this.#entries.values()) item?.cancel();
  }
}

async function confirmOpening({ name, origin }: Download): Promise<boolean> {
  if (!isProgram(name)) return true;
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: `Run ${name}?`,
    detail: `This file is a program${origin ? ` from ${origin}` : ''}. It can change this computer. Run it only if you trust where it came from.`,
    buttons: ['Run', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

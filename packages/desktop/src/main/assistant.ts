import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { registerAiHostIpc } from '@bendyline/gezel-app-kit/electron-main';
import { type KitHost, createKitHost } from '@bendyline/gezel-app-kit/host';
import { type WebContents, ipcMain } from 'electron';
import { assertTrustedSender } from './ipc-authority.ts';
import type { ProfileStore } from './store.ts';

const APP_ID = 'gloren';
const APP_NAME = 'Gloren';

/**
 * Gloren's grant from the person's own Gezel, in a file only they can read. Not
 * in the system's keychain, for the reasons that DocBlocks gives: Gezel keeps
 * its own in such files, and a keychain asks for a password after every update.
 */
function tokenFile(path: string) {
  return {
    async load(): Promise<string | null> {
      const token = await readFile(path, 'utf8').catch(() => '');
      return /^[\x21-\x7e]{1,4096}$/.test(token) ? token : null;
    },
    async save(_appId: string, token: string): Promise<void> {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(`${path}.new`, token, { mode: 0o600 });
      await rename(`${path}.new`, path);
    },
    async delete(): Promise<void> {
      await rm(path, { force: true });
    },
  };
}

/**
 * The AI behind the panel, through Gezel's app kit. It is off until the person
 * turns it on. Then it uses the Gezel they have, if they connected it, or runs
 * models inside Gloren, from a folder of Gloren's own.
 */
export function createAssistant(folder: string, store: ProfileStore): KitHost {
  // Read before the SDK points GEZEL_HOME at the private one.
  const home = process.env.GEZEL_HOME?.trim() || join(homedir(), '.gezel');
  const tokenStorage = tokenFile(join(folder, 'gezel', 'grant'));

  return createKitHost({
    connector: {
      // Loaded on first use, so that a browser without AI does not pay for it.
      async detect() {
        const { detectGezel } = await import('@bendyline/gezel-app-sdk');
        const { installed, running, version } = await detectGezel({ home });
        return { installed, running, version: version ?? null, canHost: true };
      },
      async connect({ interactive, onVerificationCode }) {
        const { connectDesktopEmbedding } = await import('@bendyline/gezel-app-sdk/host');
        return connectDesktopEmbedding(
          {
            appId: APP_ID,
            appName: APP_NAME,
            tokenStorage,
            approvalTimeoutSec: 300,
            hostWhenRefused: true,
            daemon: { home },
            host: { home: join(folder, 'gezel', 'home'), readOnlyModelHomes: [home] },
            ...(onVerificationCode ? { onVerificationCode } : {}),
          },
          { interactive },
        );
      },
      forget: () => tokenStorage.delete(),
    },
    preferences: {
      async read() {
        const saved = store.getFact('ai') as { enabled?: unknown; model?: unknown } | null;
        return {
          enabled: saved?.enabled === true,
          model: typeof saved?.model === 'string' ? saved.model : null,
        };
      },
      async write(preferences) {
        store.setFact('ai', preferences);
      },
    },
    wording: { appName: APP_NAME },
    // Catalogs need a runtime for embeddings that Gloren does not carry yet.
    knowledge: false,
    log: (message) => console.warn(`[assistant] ${message}`),
  });
}

export function serveAssistant(host: KitHost, renderers: () => WebContents[]): void {
  registerAiHostIpc({
    host,
    ipcMain,
    isTrustedSender: (event) => {
      try {
        assertTrustedSender(event as Electron.IpcMainInvokeEvent);
        // A private window has no assistant, whatever its page asks.
        return renderers().includes((event as Electron.IpcMainInvokeEvent).sender);
      } catch {
        return false;
      }
    },
    renderers,
  });
}

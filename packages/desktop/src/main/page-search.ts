import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { PageLookup, PagesFound } from '@bendyline/gloren';
import { IndexThread } from './index-thread.ts';
import type { TextIndex } from './page-archive.ts';
import { INDEX_FILE } from './page-index.ts';

/** What `search-thread.ts` does, one after another. */
export type SearchRequest =
  | { readonly kind: 'follow'; readonly pages: readonly number[]; readonly erase: boolean }
  | { readonly kind: 'find'; readonly query: PageLookup }
  | { readonly kind: 'clear' | 'close' };

export interface SearchNews {
  readonly bytes: number;
}

const threadFor = (folder: string): Worker =>
  new Worker(new URL('./search-thread.js', import.meta.url), { workerData: folder });

/** Delete a database, with what SQLite writes beside it. */
export async function removeDatabase(path: string): Promise<void> {
  for (const end of ['', '-wal', '-shm']) {
    await rm(`${path}${end}`, { force: true, maxRetries: 5 });
  }
}

/** The index of the pages, in a thread of its own. */
export class PageSearch implements TextIndex {
  readonly #path: string;
  readonly #thread: IndexThread<SearchRequest, SearchNews>;
  #bytes = 0;

  constructor(folder: string, newThread = threadFor) {
    this.#path = join(folder, INDEX_FILE);
    this.#thread = new IndexThread({
      name: 'search',
      isOff: 'Pages cannot be searched now.',
      newThread: () => newThread(folder),
      startOver: () => {
        this.#bytes = 0;
        return removeDatabase(this.#path);
      },
      onNews: ({ bytes }) => {
        this.#bytes = bytes;
      },
    });
  }

  get bytes(): number {
    return this.#bytes;
  }

  /** From now on, it reads what it does not know yet. The first page to follow starts it as well. */
  start(): void {
    this.#thread.start();
  }

  async follow(pages: readonly number[], erase = false): Promise<void> {
    try {
      await this.#thread.ask({ kind: 'follow', pages, erase });
    } catch (error) {
      console.warn(`[search] ${(error as Error).message}`);
      if (erase) await this.#thread.deleteAll();
    }
  }

  async clear(): Promise<void> {
    if (!this.#thread.isRunning && !existsSync(this.#path)) return;
    await this.#thread.ask({ kind: 'clear' }).catch(() => this.#thread.deleteAll());
  }

  find(query: PageLookup): Promise<Omit<PagesFound, 'keeping'>> {
    return this.#thread.ask({ kind: 'find', query }) as Promise<Omit<PagesFound, 'keeping'>>;
  }

  close(): Promise<void> {
    return this.#thread.close({ kind: 'close' });
  }
}

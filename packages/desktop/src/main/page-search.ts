import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { PageLookup, PagesFound } from '@bendyline/gloren';
import type { TextIndex } from './page-archive.ts';
import { INDEX_FILE } from './page-index.ts';

/** What `search-thread.ts` does, one after another. */
export type SearchRequest =
  | { readonly kind: 'follow'; readonly pages: readonly number[]; readonly erase: boolean }
  | { readonly kind: 'find'; readonly query: PageLookup }
  | { readonly kind: 'clear' | 'close' };

/** An answer has the number of its question. Without one, there is only less to do than before. */
export interface SearchAnswer {
  readonly id: number | null;
  readonly bytes: number;
  readonly value?: unknown;
  readonly problem?: string;
}

interface Asked {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

const CLOSE_WITHIN_MS = 3_000;
/** When it fails again, something else is wrong than what was in the file. */
const STARTS = 2;

const threadFor = (folder: string): Worker =>
  new Worker(new URL('./search-thread.js', import.meta.url), { workerData: folder });

/**
 * The index of the pages, in a thread of its own: it would stop the whole browser while it reads
 * and searches. Nothing is only there, so when the file is damaged, it is made again.
 */
export class PageSearch implements TextIndex {
  readonly #folder: string;
  readonly #newThread: (folder: string) => Worker;
  #thread: Worker | null = null;
  #starts = 0;
  #closed = false;
  /** Its last thread is gone, and its files soon will be. */
  #cleaning: Promise<void> = Promise.resolve();
  readonly #asked = new Map<number, Asked>();
  #count = 0;
  #bytes = 0;

  constructor(folder: string, newThread = threadFor) {
    this.#folder = folder;
    this.#newThread = newThread;
  }

  get bytes(): number {
    return this.#bytes;
  }

  /** From now on, it reads what it does not know yet. The first page to follow starts it as well. */
  start(): void {
    if (this.#thread || this.#closed || this.#starts >= STARTS) return;
    this.#starts += 1;
    const thread = this.#newThread(this.#folder);
    this.#thread = thread;
    thread.on('message', ({ id, bytes, value, problem }: SearchAnswer) => {
      this.#bytes = bytes;
      const asked = id === null ? undefined : this.#asked.get(id);
      if (!asked || id === null) return;
      this.#asked.delete(id);
      if (problem === undefined) asked.resolve(value);
      else asked.reject(new Error(problem));
    });
    thread.on('error', (error) => console.warn(`[search] ${(error as Error).message}`));
    thread.on('exit', () => {
      this.#thread = null;
      const asked = [...this.#asked.values()];
      this.#asked.clear();
      if (!this.#closed) this.#cleaning = this.#startOver();
      for (const { reject } of asked) reject(new Error('The index of pages stopped.'));
    });
  }

  async #startOver(): Promise<void> {
    this.#bytes = 0;
    for (const end of ['', '-wal', '-shm']) {
      await rm(join(this.#folder, `${INDEX_FILE}${end}`), { force: true, maxRetries: 5 });
    }
    this.start();
  }

  async #ask(request: SearchRequest): Promise<unknown> {
    await this.#cleaning;
    this.start();
    const thread = this.#thread;
    if (!thread) throw new Error('Pages cannot be searched now.');
    this.#count += 1;
    const id = this.#count;
    return new Promise((resolve, reject) => {
      this.#asked.set(id, { resolve, reject });
      thread.postMessage({ id, request });
    });
  }

  async follow(pages: readonly number[], erase = false): Promise<void> {
    try {
      await this.#ask({ kind: 'follow', pages, erase });
    } catch (error) {
      console.warn(`[search] ${(error as Error).message}`);
      if (erase) await this.#deleteAll();
    }
  }

  async clear(): Promise<void> {
    if (!this.#thread && !existsSync(join(this.#folder, INDEX_FILE))) return;
    await this.#ask({ kind: 'clear' }).catch(() => this.#deleteAll());
  }

  /** What has to go goes with the whole file, if there is no other way. */
  async #deleteAll(): Promise<void> {
    await this.#thread?.terminate();
    await this.#cleaning;
  }

  find(query: PageLookup): Promise<Omit<PagesFound, 'keeping'>> {
    return this.#ask({ kind: 'find', query }) as Promise<Omit<PagesFound, 'keeping'>>;
  }

  async close(): Promise<void> {
    const thread = this.#thread;
    this.#closed = true;
    if (!thread) return;
    const late = setTimeout(() => void thread.terminate(), CLOSE_WITHIN_MS);
    await this.#ask({ kind: 'close' }).catch(() => {});
    clearTimeout(late);
  }
}

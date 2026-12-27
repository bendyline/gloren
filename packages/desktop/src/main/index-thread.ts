import type { Worker } from 'node:worker_threads';

/** An answer has the number of its question. Without one, it is news that nobody asked for. */
export interface ThreadAnswer<News> {
  readonly id: number | null;
  readonly news: News;
  readonly value?: unknown;
  readonly problem?: string;
}

interface Asked {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface Options<News> {
  /** For a warning. */
  readonly name: string;
  /** What to tell people when it is not there, as in `Pages cannot be searched now.` */
  readonly isOff: string;
  newThread(): Worker;
  /** Delete what may be damaged. Nothing is only there, so the next thread makes it again. */
  startOver(): Promise<void>;
  /** With each answer. */
  onNews(news: News): void;
}

const CLOSE_WITHIN_MS = 3_000;
/** When it fails again, something else is wrong than what was in the file. */
const STARTS = 2;

/**
 * A thread with an index in it, which would stop the whole browser while it reads and searches.
 * It is told one thing after another. When its file is damaged, it ends, and another one begins.
 */
export class IndexThread<Request extends { readonly kind: string }, News> {
  readonly #options: Options<News>;
  #thread: Worker | null = null;
  #starts = 0;
  #closed = false;
  /** The last thread is gone, and its files soon will be. */
  #cleaning: Promise<void> = Promise.resolve();
  readonly #asked = new Map<number, Asked>();
  #count = 0;

  constructor(options: Options<News>) {
    this.#options = options;
  }

  get isRunning(): boolean {
    return this.#thread !== null;
  }

  /** The first question starts it as well. */
  start(): void {
    if (this.#thread || this.#closed || this.#starts >= STARTS) return;
    this.#starts += 1;
    const { name, isOff, newThread, onNews } = this.#options;
    const thread = newThread();
    this.#thread = thread;
    thread.on('message', ({ id, news, value, problem }: ThreadAnswer<News>) => {
      onNews(news);
      const asked = id === null ? undefined : this.#asked.get(id);
      if (!asked || id === null) return;
      this.#asked.delete(id);
      if (problem === undefined) asked.resolve(value);
      else asked.reject(new Error(problem));
    });
    thread.on('error', (error) => console.warn(`[${name}] ${(error as Error).message}`));
    thread.on('exit', () => {
      this.#thread = null;
      const asked = [...this.#asked.values()];
      this.#asked.clear();
      if (!this.#closed) this.#cleaning = this.#startOver();
      for (const { reject } of asked) reject(new Error(isOff));
    });
  }

  async #startOver(): Promise<void> {
    await this.#options.startOver();
    this.start();
  }

  async ask(request: Request): Promise<unknown> {
    await this.#cleaning;
    this.start();
    const thread = this.#thread;
    if (!thread) throw new Error(this.#options.isOff);
    this.#count += 1;
    const id = this.#count;
    return new Promise((resolve, reject) => {
      this.#asked.set(id, { resolve, reject });
      thread.postMessage({ id, request });
    });
  }

  /** What has to go goes with the whole file, if there is no other way. */
  async deleteAll(): Promise<void> {
    await this.#thread?.terminate();
    await this.#cleaning;
  }

  /** The request has to end the thread. */
  async close(request: Request): Promise<void> {
    const thread = this.#thread;
    this.#closed = true;
    if (!thread) return;
    const late = setTimeout(() => void thread.terminate(), CLOSE_WITHIN_MS);
    await this.ask(request).catch(() => {});
    clearTimeout(late);
  }
}

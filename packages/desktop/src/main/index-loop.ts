import { parentPort } from 'node:worker_threads';
import type { ThreadAnswer } from './index-thread.ts';

interface Served<Request, News> {
  /** For a warning. */
  readonly name: string;
  answer(request: Request): unknown;
  /** Do one piece of what there is to do. Returns whether that was all. */
  work(): boolean;
  news(): News;
  close(): void;
}

/** SQLite found something that it cannot have written. The thread ends, and the file goes with it. */
const isDamage = (error: unknown): boolean =>
  [11, 26].includes(Number((error as { errcode?: number }).errcode) & 0xff);

/**
 * What a thread with an index does: it answers questions, and works through what there is to do in
 * between. `index-thread.ts` is the other side. Returns a way to say that there is more to do.
 */
export function serveIndex<Request extends { readonly kind: string }, News>({
  name,
  answer,
  work,
  news,
  close,
}: Served<Request, News>): () => void {
  const port = parentPort;
  if (!port) throw new Error('This is only for a thread.');
  let isPlanned = false;
  let isClosed = false;

  const say = (what: Omit<ThreadAnswer<News>, 'news'>) => {
    if (!isClosed) port.postMessage({ ...what, news: news() } satisfies ThreadAnswer<News>);
  };

  /** Piece by piece, so that a question does not have to wait for all of them. */
  const goOn = () => {
    if (isPlanned) return;
    isPlanned = true;
    setImmediate(() => {
      isPlanned = false;
      if (isClosed) return;
      try {
        if (work()) say({ id: null });
        else goOn();
      } catch (error) {
        if (isDamage(error)) throw error;
        // Such as a full disk. The next change is the next try.
        console.warn(`[${name}] ${(error as Error).message}`);
      }
    });
  };

  port.on('message', async ({ id, request }: { id: number; request: Request }) => {
    if (request.kind === 'close') {
      // The end of the thread is the answer.
      isClosed = true;
      close();
      port.close();
      return;
    }
    try {
      const value = await answer(request);
      say({ id, value });
    } catch (error) {
      // Outside the promise, so that it ends the thread.
      if (isDamage(error))
        setImmediate(() => {
          throw error;
        });
      else say({ id, problem: (error as Error).message });
    }
    goOn();
  });
  goOn();
  return goOn;
}

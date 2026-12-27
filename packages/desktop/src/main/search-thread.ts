import { parentPort, workerData } from 'node:worker_threads';
import { PageIndex } from './page-index.ts';
import type { SearchAnswer, SearchRequest } from './page-search.ts';

// The thread of the index. `page-search.ts` starts it, and is the only one that talks to it.

const port = parentPort;
if (!port) throw new Error('This is only for a thread.');
const index = new PageIndex(workerData as string);
let isPlanned = false;
let isClosed = false;

/** SQLite found something that it cannot have written. The thread ends, and the file goes with it. */
const isDamage = (error: unknown): boolean =>
  [11, 26].includes(Number((error as { errcode?: number }).errcode) & 0xff);

const say = (answer: Omit<SearchAnswer, 'bytes'>) =>
  port.postMessage({ ...answer, bytes: index.bytes } satisfies SearchAnswer);

function answer(request: SearchRequest): unknown {
  switch (request.kind) {
    case 'follow':
      return index.follow(request.pages, request.erase);
    case 'find':
      return index.find(request.query);
    case 'clear':
      return index.clear();
    case 'close':
      isClosed = true;
      index.close();
      port?.close();
  }
}

/** Piece by piece, so that a question does not have to wait for all of them. */
function goOn(): void {
  if (isPlanned) return;
  isPlanned = true;
  setImmediate(() => {
    isPlanned = false;
    if (isClosed) return;
    try {
      if (index.work()) say({ id: null });
      else goOn();
    } catch (error) {
      if (isDamage(error)) throw error;
      // Such as a full disk. The next change of a page is the next try.
      console.warn(`[search] ${(error as Error).message}`);
    }
  });
}

port.on('message', ({ id, request }: { id: number; request: SearchRequest }) => {
  try {
    const value = answer(request);
    // The end of the thread is the answer then.
    if (isClosed) return;
    say({ id, value });
  } catch (error) {
    if (isDamage(error)) throw error;
    say({ id, problem: (error as Error).message });
  }
  goOn();
});
goOn();

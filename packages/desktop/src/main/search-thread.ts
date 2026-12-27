import { workerData } from 'node:worker_threads';
import { serveIndex } from './index-loop.ts';
import { PageIndex } from './page-index.ts';
import type { SearchNews, SearchRequest } from './page-search.ts';

// The thread of the index of pages. `page-search.ts` starts it, and is the only one that talks to it.

const index = new PageIndex(workerData as string);

serveIndex<SearchRequest, SearchNews>({
  name: 'search',
  answer(request) {
    switch (request.kind) {
      case 'follow':
        return index.follow(request.pages, request.erase);
      case 'find':
        return index.find(request.query);
      case 'clear':
        return index.clear();
    }
  },
  work: () => index.work(),
  news: () => ({ bytes: index.bytes }),
  close: () => index.close(),
});

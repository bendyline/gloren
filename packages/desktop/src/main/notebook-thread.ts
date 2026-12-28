import { workerData } from 'node:worker_threads';
import { serveIndex } from './index-loop.ts';
import type { NotebookNews, NotebookRequest } from './notebook-host.ts';
import { Notebook, type NotebookPlace } from './notebook.ts';

// The thread of the notebook. `notebook-host.ts` starts it, and is the only one that talks to it.

let goOn = () => {};
const notebook = new Notebook(workerData as NotebookPlace, () => goOn());
let listed: NotebookNews['remembered'] = null;
let listedAt = -1;

goOn = serveIndex<NotebookRequest, NotebookNews>({
  name: 'notebook',
  answer(request) {
    switch (request.kind) {
      case 'look':
        return notebook.look();
      case 'find':
        return notebook.find(request.query, request.meaning);
      case 'look-up':
        return notebook.lookUp(request.query, request.meaning);
      case 'related':
        return notebook.related(request.posts);
      case 'sources':
        return notebook.sources(request.text, request.from, request.meaning);
      case 'unread':
        return notebook.unread(request.most);
      case 'learn':
        return notebook.learn(request.parts);
      case 'set-added':
        return notebook.setAdded(request.folders);
      case 'inspect-to-add':
        return notebook.inspectToAdd(request.folder);
      case 'begin':
        return notebook.begin(request.folder);
      case 'folder-path':
        return notebook.folderPath(request.folder);
      case 'get':
        return notebook.get(request.id);
      case 'of-page':
        return notebook.noteOfPage(request.address);
      case 'keep':
        return notebook.keep(request.note, request.content, request.pictures);
      case 'edit':
        return notebook.edit(request.id, request.version, request.edit);
      case 'removal':
        return notebook.removal(request.id);
      case 'path':
        return notebook.pathOf(request.id);
      case 'picture':
        return notebook.picture(request.id, request.name);
      case 'inspect':
        return notebook.inspect(request.folder);
      case 'move':
        return notebook.move(request.folder);
      case 'use':
        return notebook.use(request.folder, request.isUsual);
    }
  },
  work: () => notebook.work(),
  news() {
    const { state, meanings, changes, isComplete } = notebook;
    if (changes === listedAt && isComplete === listed?.isComplete) {
      return { state, meanings, changes, remembered: null };
    }
    // It can be long, so it only goes along when it is another one.
    const before = JSON.stringify(listed);
    listed = { pages: notebook.remembered(), isComplete };
    listedAt = changes;
    const isSame = JSON.stringify(listed) === before;
    return { state, meanings, changes, remembered: isSame ? null : listed };
  },
  close: () => notebook.close(),
});

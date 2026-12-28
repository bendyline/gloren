import { randomUUID } from 'node:crypto';
import {
  constants,
  type FSWatcher,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import {
  type FoundNote,
  type FoundNotes,
  type Note,
  type NoteChanged,
  type NoteLookup,
  type NoteQuery,
  type NotebookFolder,
  type NotebookProblem,
  type NotebookState,
  type NotesFound,
  addedFolderOf,
} from '@bendyline/gloren';
import type { Meaning } from './meaning.ts';
import { type Content, type LoadedPicture, pictureEnding, writeContent } from './note-content.ts';
import {
  ABOUT_THIS_NOTEBOOK,
  FORMER_ABOUTS,
  type NewNote,
  type NoteEdit,
  editNote,
  fileStem,
  newNote,
  placeOf,
  readNote,
} from './note-file.ts';
import { UNNAMED, hash } from './note-names.ts';
import type { Related } from './notebook-host.ts';
import {
  type DraftSources,
  type FileState,
  type LearntPart,
  NotebookIndex,
  type PartToRead,
  type PostToRelate,
  type RememberedPage,
  nameOf,
  versionOf,
} from './notebook-index.ts';

const README = 'README.md';
const PICTURES = 'pictures';
const NOTE = /\.(?:md|markdown)$/i;
/** What counts as a note in a folder that the person added. Not all programs write Markdown. */
const NOTE_ELSEWHERE = /\.(?:md|markdown|mdx|txt)$/i;
/** Such as those of programs, and what they downloaded. */
const NOT_LOOKED_INTO = /(?:^|\/)(?:\.[^/]*|node_modules)$/;
/** Of an added folder. Whoever chooses a whole drive did not mean it. */
const MOST_NOTES = 10_000;
const MOST_ENTRIES = 200_000;
/** Files that Gloren is just writing, or was when the computer went off. */
const UNFINISHED = /^\.gloren-[\w-]+\.tmp$/;
const UNFINISHED_MS = 86_400_000;
const LARGEST_NOTE = 5_000_000;
const LARGEST_SHOWN = 20_000_000;
const DEEPEST = 16;
/** Enough to say what somebody cares about. */
const MOST_TAGS = 20;
/** A program that saves a file, and a service that syncs a folder, make many changes at once. */
const QUIET_MS = 400;
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRIES = 6;

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';
const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(error));

const TYPES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

export interface NotebookPlace {
  readonly folder: string;
  /** Whether that is where every notebook begins, and not a folder that the person chose. */
  readonly isUsual: boolean;
  /** The file of the index. */
  readonly index: string;
  /** Folders from elsewhere. */
  readonly added?: readonly AddedFolder[];
}

/** A folder that the person added. It stays where it is. */
export type AddedFolder = Pick<NotebookFolder, 'id' | 'name' | 'path'>;

/** What the thread knows. Which folders are for drafts is a decision of the person, and not here. */
export interface NotebookThreadState
  extends Omit<NotebookState, 'folders' | 'notesInDrafts' | 'meaning'> {
  readonly folders: readonly Omit<NotebookFolder, 'inDrafts'>[];
}

type FoundFile = FileState & { readonly madeAt: number };

/** The folder of the notebook, or one that the person added, and how far Gloren knows it. */
class Root {
  path: string;
  /** Null for the notebook itself. */
  readonly added: AddedFolder | null;
  isLookWanted = true;
  /** Files that changed, and still have to be read. */
  readonly waiting = new Map<string, FoundFile>();
  problem: NotebookProblem | null = null;
  /** Whether all files were there at the last look, so that what is not known is gone. */
  isWhole = false;
  watcher: FSWatcher | null = null;
  timer: NodeJS.Timeout | undefined;

  constructor(path: string, added: AddedFolder | null) {
    this.path = path;
    this.added = added;
  }

  /** What files are called in the index, by their way from here. */
  nameOf(way: string): string {
    return this.added ? `${this.added.id}/${way}` : way;
  }

  unfollow(): void {
    clearTimeout(this.timer);
    this.watcher?.close();
    this.watcher = null;
  }
}

/** What has to go when a note does. Paths as the system knows them. */
export interface Removal {
  readonly notes: readonly string[];
  /** Pictures that no other note shows. */
  readonly pictures: readonly string[];
  readonly title: string;
  /** Whether the person wrote something in it. */
  readonly hasWords: boolean;
  /** Whether it is in a folder that they added. */
  readonly isElsewhere: boolean;
}

/** What is in a folder that the person chose for the notebook. */
export type Chosen =
  /** Nothing, or it is not there yet. */
  | 'empty'
  | 'notebook'
  | 'other'
  /** It is the present folder, in it, or around it. */
  | 'same'
  | 'overlapping';

/**
 * The folder with the person's notes. It is theirs: they change it with other programs, and a sync
 * service with other computers. So Gloren looks before it writes, never writes over what it did
 * not read, and does not take a folder for empty only because it is not there.
 *
 * All of this blocks, so it belongs into a thread of its own: see `notebook-thread.ts`.
 */
export class Notebook {
  readonly #own: Root;
  #added: readonly Root[] = [];
  #isUsual: boolean;
  readonly #index: NotebookIndex;
  readonly #wake: () => void;
  #isMoving = false;

  /** `wake` is called when there is something to do. */
  constructor({ folder, isUsual, index, added = [] }: NotebookPlace, wake: () => void = () => {}) {
    this.#own = new Root(folder, null);
    this.#isUsual = isUsual;
    this.#index = new NotebookIndex(index, folder);
    this.#wake = wake;
    this.setAdded(added);
  }

  /** The notebook itself first, so that it does not wait for the others. */
  get #roots(): readonly Root[] {
    return [this.#own, ...this.#added];
  }

  get #folder(): string {
    return this.#own.path;
  }

  close(): void {
    for (const root of this.#roots) root.unfollow();
    this.#index.close();
  }

  get state(): NotebookThreadState {
    const { size } = this.#index;
    return {
      folder: this.#folder,
      notes: size,
      waiting: this.#waitingCount,
      problem: this.#own.problem,
      folders: this.#added.flatMap(({ added, problem }) =>
        added ? [{ ...added, notes: this.#index.sizeOf(added.id), problem }] : [],
      ),
    };
  }

  get #waitingCount(): number {
    return this.#roots.reduce((sum, { waiting }) => sum + waiting.size, 0);
  }

  /** Goes up with everything that a list of notes could show. */
  get changes(): number {
    return this.#index.changes;
  }

  remembered(): RememberedPage[] {
    return this.#index.remembered();
  }

  /** Whether what is not known now is not in the notebook. */
  get isComplete(): boolean {
    const { isWhole, isLookWanted, waiting } = this.#own;
    return isWhole && !isLookWanted && waiting.size === 0;
  }

  // Folders from elsewhere

  /** These are all that there are. What was read from others is forgotten, and nothing else happens. */
  setAdded(folders: readonly AddedFolder[]): void {
    const before = new Map(this.#added.map((root) => [root.added?.id, root]));
    this.#added = folders.map((folder) => before.get(folder.id) ?? new Root(folder.path, folder));
    for (const root of before.values()) if (!this.#added.includes(root)) root.unfollow();
    this.#index.setFolders(new Map(folders.map(({ id, name }) => [id, name])));
    this.#wake();
  }

  /** How many notes are in a folder that the person wants to add. Throws when it cannot be one. */
  inspectToAdd(folder: string): number {
    for (const { path, added } of this.#roots) {
      const it = added ? `“${added.name}”, which you added` : 'your notebook';
      if (relative(path, folder) === '') {
        throw new Error(
          added ? `You added this folder already: “${added.name}”.` : `This is ${it}.`,
        );
      }
      if (isInside(path, folder)) throw new Error(`This folder is in ${it}. It is there already.`);
      if (isInside(folder, path)) {
        throw new Error(`This folder is around ${it}. Choose one that is not.`);
      }
    }
    // Says why, if it cannot be read.
    readdirSync(folder);
    return filesBelow(folder, { ...ELSEWHERE, most: MOST_NOTES }).files.size;
  }

  /** Begin a note in an added folder, or in one below it, as `CountedFolder.id`. */
  begin(folder: string): Note {
    const root = this.#added.find(({ added }) => added?.id === addedFolderOf(folder));
    if (!root) throw new Error('This folder is not in the notebook any more.');
    const at = this.#pathOf(folder);
    if (!existsSync(at)) throw new Error(`This folder is not there: ${at}`);
    for (let number = 1; number < 1_000; number += 1) {
      const file = `${folder}/${UNNAMED}${number === 1 ? '' : ` ${number}`}.md`;
      // Without what Gloren writes at the top of its own notes. This is another program's folder.
      if (!writeNew(this.#pathOf(file), `# ${UNNAMED}\n`)) continue;
      this.#take(file);
      const note = this.get(this.#index.idOf(file) ?? '');
      if (note) return note;
    }
    throw new Error('The note could not be saved.');
  }

  /** Where an added folder is, or one below it. Null when it is not there. */
  folderPath(folder: string): string | null {
    const isKnown = this.#added.some(({ added }) => added?.id === addedFolderOf(folder));
    const path = isKnown ? this.#pathOf(folder) : null;
    return path !== null && existsSync(path) ? path : null;
  }

  // Following the folder

  /** Look at all files soon. Only those that changed are read. */
  look(roots: readonly Root[] = this.#roots): void {
    for (const root of roots) root.isLookWanted = true;
    this.#wake();
  }

  /** Do one piece of what there is to do. Returns whether that was all. */
  work(): boolean {
    const isBusy = ({ isLookWanted, waiting }: Root) => isLookWanted || waiting.size > 0;
    const root = this.#roots.find(isBusy);
    if (root?.isLookWanted) {
      root.isLookWanted = false;
      this.#walk(root);
    } else if (root) {
      const [next] = root.waiting;
      if (next) {
        root.waiting.delete(next[0]);
        this.#read(root, ...next);
      }
    }
    if (this.#roots.some(isBusy)) return false;
    this.#index.tidy();
    return true;
  }

  #walk(root: Root): void {
    const known = this.#index.files(root.added?.id ?? null);
    root.waiting.clear();
    root.isWhole = false;
    let isEmpty = false;
    try {
      isEmpty = readdirSync(root.path).length === 0;
    } catch (error) {
      const isNew = !root.added && this.#isUsual && known.size === 0 && isMissing(error);
      root.problem = isNew ? null : isMissing(error) ? 'missing' : 'unreadable';
      root.isWhole = isNew;
      return;
    }
    // As where a drive or an account should be. Gloren itself never leaves it without a file.
    if (isEmpty && known.size > 0) {
      root.problem = 'missing';
      return;
    }
    const { files: found, isWhole } = filesBelow(root.path, root.added ? ELSEWHERE : IN_NOTEBOOK);
    const files = new Map([...found].map(([way, state]) => [root.nameOf(way), state]));
    for (const [path, state] of files) {
      const before = known.get(path);
      if (before?.mtime !== state.mtime || before.size !== state.size) {
        root.waiting.set(path, state);
      }
    }
    root.problem = isWhole ? null : 'unreadable';
    root.isWhole = isWhole;
    if (isWhole) {
      for (const path of known.keys()) {
        // It may have come while this was looking.
        if (!files.has(path) && !existsSync(this.#pathOf(path))) this.#index.remove(path);
      }
    }
    this.#follow(root);
  }

  #read(root: Root, file: string, state: FoundFile): void {
    try {
      this.#index.put(file, this.#textOf(file), state, state.madeAt);
    } catch (error) {
      if (isMissing(error)) this.#index.remove(file);
      else if (codeOf(error) || error instanceof TypeError) {
        // Another program holds it, it is only in a cloud that cannot be reached, or it is no text.
        root.problem = 'unreadable';
        root.isWhole = false;
      } else throw error;
    }
  }

  /** The system says that something changed. It does not say reliably what, so that only means to look. */
  #follow(root: Root): void {
    if (root.watcher) return;
    try {
      const watcher = watch(root.path, { recursive: true }, (_event, name) => {
        if (name && UNFINISHED.test(nameOf(String(name).replaceAll(sep, '/')))) return;
        clearTimeout(root.timer);
        root.timer = setTimeout(() => this.look([root]), QUIET_MS);
      });
      root.watcher = watcher;
      watcher.on('error', () => root.unfollow());
    } catch {
      // Not every drive can say it. Then Gloren looks when its window comes to the front.
    }
  }

  // Files

  #rootOf(file: string): Root {
    const id = addedFolderOf(file);
    const root = id === null ? this.#own : this.#added.find(({ added }) => added?.id === id);
    if (!root) throw new Error('This folder is not in the notebook any more.');
    return root;
  }

  #pathOf(file: string): string {
    const root = this.#rootOf(file);
    const way = root.added ? file.slice(root.added.id.length + 1) : file;
    return join(root.path, ...way.split('/'));
  }

  #textOf(file: string): string {
    const path = this.#pathOf(file);
    if (statSync(path).size > LARGEST_NOTE) throw new TypeError('Too large for a note.');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  }

  /** Make the folder if this is the first note, but not where one should be. */
  #prepare(): void {
    const own = this.#own;
    if (this.#isMoving) throw new Error('The notebook is just moving. Try again in a moment.');
    if (own.isLookWanted) {
      own.isLookWanted = false;
      this.#walk(own);
    }
    if (own.problem === 'missing') {
      throw new Error(`The folder of your notebook is not there: ${this.#folder}`);
    }
    mkdirSync(this.#folder, { recursive: true });
    introduce(this.#folder);
    this.#follow(own);
  }

  /** Read a file that was just written. */
  #take(file: string): void {
    const path = this.#pathOf(file);
    const { mtimeMs, size, birthtimeMs } = statSync(path);
    this.#index.put(file, this.#textOf(file), { mtime: mtimeMs, size }, birthtimeMs || mtimeMs);
    this.#rootOf(file).waiting.delete(file);
  }

  // Notes

  find(query: NoteQuery, meaning: Meaning | null = null): NotesFound {
    return this.#index.find(query, meaning);
  }

  lookUp(query: NoteLookup, meaning: Meaning | null = null): Omit<FoundNotes, 'keeping'> {
    return { ...this.#index.lookUp(query, meaning), waiting: this.#waitingCount };
  }

  sources(text: string, from: DraftSources, meaning: Meaning | null = null): FoundNote[] {
    return this.#index.sources(text, from, meaning);
  }

  /** How many parts the notes have, and how many of them were read for what they mean. */
  get meanings(): { readonly total: number; readonly read: number } {
    return this.#index.meanings;
  }

  unread(most: number): PartToRead[] {
    return this.#index.unread(most);
  }

  learn(parts: readonly LearntPart[]): void {
    this.#index.learn(parts);
  }

  related(posts: readonly PostToRelate[]): Related {
    return { posts: this.#index.related(posts), tags: this.#index.tags(MOST_TAGS) };
  }

  /** The note as it is now, whatever the index still says. */
  get(id: string): Note | null {
    const [file] = this.#index.filesOf(id);
    if (file === undefined) return null;
    try {
      this.#take(file);
    } catch (error) {
      if (!isMissing(error)) throw new Error(`Gloren cannot read ${this.#pathOf(file)}.`);
      const root = this.#rootOf(file);
      if (root.problem !== 'missing' && existsSync(root.path)) this.#index.remove(file);
      this.look([root]);
      return null;
    }
    // Another program may have given it another id.
    const head = this.#index.head(id);
    if (!head) return null;
    const text = this.#textOf(head.file);
    const { own, saved } = readNote(text);
    return { ...head, ownText: own, savedText: saved, version: versionOf(text) };
  }

  /** The note of a page, or of the post that a page is about. */
  noteOfPage(address: string): Note | null {
    const id = this.#index.idOfPage(address);
    return id === null ? null : this.get(id);
  }

  /**
   * The person liked or remembered this, or began a note. When there is a note already, it only
   * learns that. What it was made from is saved once, and never again.
   */
  keep(note: NewNote, content: Content | null, loaded: readonly LoadedPicture[]): Note {
    this.#prepare();
    let known = this.get(note.id);
    if (!known) {
      this.#create(note);
      known = this.get(note.id);
    }
    if (!known) throw new Error('The note could not be saved.');
    let saved: string | undefined;
    if (content && known.savedText === null) {
      const up = '../'.repeat(known.file.split('/').length - 1);
      const { text, pictures } = writeContent(content, loaded, `${up}${PICTURES}/`);
      for (const [name, body] of pictures) writeNew(this.#pathOf(`${PICTURES}/${name}`), body);
      saved = text;
    }
    const edit: NoteEdit = {
      rememberedAt: known.rememberedAt ? undefined : note.rememberedAt,
      likedAt: known.likedAt ? undefined : note.likedAt,
      unlikedAt: known.unlikedAt && note.likedAt ? null : undefined,
      saved,
    };
    this.edit(note.id, null, edit);
    return this.get(note.id) ?? known;
  }

  /** Two notes can want the same name. Only another note with this id would be the same one. */
  #create(note: NewNote): void {
    const text = newNote(note);
    const place = placeOf(note);
    for (let number = 1; number < 1_000; number += 1) {
      const file = number === 1 ? place : place.replace(/\.md$/, ` ${number}.md`);
      const isNew = writeNew(this.#pathOf(file), text);
      if (isNew || readNote(this.#textOf(file)).id === note.id) {
        this.#take(file);
        return;
      }
    }
  }

  /**
   * Change some of a note. With a version, only when its file is still the one that has it. Null
   * when the note is not there.
   */
  edit(id: string, version: string | null, edit: NoteEdit): NoteChanged | null {
    // A note from elsewhere does not need the folder of the notebook.
    if (this.#index.head(id)?.folder == null) this.#prepare();
    const note = this.get(id);
    if (!note) return null;
    if (version !== null && note.version !== version) return { kind: 'other', note };
    const text = this.#textOf(note.file);
    const next = editNote(text, edit);
    if (next !== text) {
      if (versionOf(this.#textOf(note.file)) !== note.version) return this.edit(id, version, edit);
      writeOver(this.#pathOf(note.file), next);
      this.#take(this.#renamed(note, edit.title));
    }
    const changed = this.get(id);
    return changed && { kind: 'saved', note: changed };
  }

  /** A note of the person's own is called what they call it, unless they gave its file another name. */
  #renamed({ id, kind, title, file }: Note, next: string | undefined): string {
    if (next !== undefined && addedFolderOf(file)) return this.#named(file, title, next);
    if (next === undefined || kind !== 'note' || !file.startsWith('notes/')) return file;
    const stem = placeOf({ id, kind, title }).replace(/\.md$/, '');
    if (!file.startsWith(stem) || !/^(?: \d+)?\.md$/.test(file.slice(stem.length))) return file;
    const place = placeOf({ id, kind, title: next });
    if (place === file) return file;
    for (let number = 1; number < 1_000; number += 1) {
      const to = number === 1 ? place : place.replace(/\.md$/, ` ${number}.md`);
      const isFree = !existsSync(this.#pathOf(to)) || to.toLowerCase() === file.toLowerCase();
      if (!isFree) continue;
      retried(() => renameSync(this.#pathOf(file), this.#pathOf(to)));
      this.#index.remove(file);
      return to;
    }
    return file;
  }

  /**
   * A file in an added folder gets its name with its first title, while it still has the one from
   * `begin`. All others keep theirs: links and addresses may lead to them.
   */
  #named(file: string, title: string, next: string): string {
    const [name, at] = [nameOf(file), file.slice(0, file.lastIndexOf('/') + 1)];
    const stem = fileStem(next);
    if (title !== UNNAMED || !stem || !/^New note(?: \d+)?\.md$/.test(name)) return file;
    for (let number = 1; number < 1_000; number += 1) {
      const to = `${at}${stem}${number === 1 ? '' : ` ${number}`}.md`;
      if (existsSync(this.#pathOf(to))) continue;
      retried(() => renameSync(this.#pathOf(file), this.#pathOf(to)));
      this.#index.rename(file, to);
      return to;
    }
    return file;
  }

  /** What has to go with a note. Null when it is not there. */
  removal(id: string): Removal | null {
    const note = this.#index.head(id);
    if (!note) return null;
    if (note.folder !== null) {
      // It was there before Gloren was, so the person is always asked, and nothing goes along.
      const path = this.#pathOf(note.file);
      return {
        ...{ notes: [path], pictures: [], title: note.title },
        ...{ hasWords: true, isElsewhere: true },
      };
    }
    if (this.#isMoving) throw new Error('The notebook is just moving. Try again in a moment.');
    const files = this.#index.filesOf(id);
    if (this.isComplete) files.push(...this.#index.leftWithout(id));
    return {
      notes: files.map((file) => this.#pathOf(file)),
      pictures: this.isComplete
        ? this.#index
            .picturesOnlyIn(files)
            .map((name) => this.#pathOf(`${PICTURES}/${name}`))
            .filter((path) => existsSync(path))
        : [],
      title: note.title,
      hasWords: note.own !== '' || note.tags.length > 0 || (note.kind === 'note' && !!note.saved),
      isElsewhere: false,
    };
  }

  /** The file of a note, or without one the folder. */
  pathOf(id: string | null): string | null {
    const [file] = id === null ? [] : this.#index.filesOf(id);
    if (id === null) return existsSync(this.#folder) ? this.#folder : null;
    return file === undefined ? null : this.#pathOf(file);
  }

  /** A picture that a note shows, as a `data:` address. Null when it is none, or not in the notebook. */
  picture(id: string, name: string): string | null {
    const [file] = this.#index.filesOf(id);
    if (file === undefined || /^[a-z][a-z0-9+.-]*:/i.test(name)) return null;
    let path = name;
    try {
      path = decodeURIComponent(name);
    } catch {
      // It is not written as an address.
    }
    const root = this.#rootOf(file);
    const beside = join(dirname(this.#pathOf(file)), path);
    // The note may have been moved, and then its way to the pictures leads elsewhere. In a blog, the
    // way may begin at the top of the site.
    const other = join(root.path, root.added ? path : `${PICTURES}/${nameOf(name)}`);
    for (const one of [beside, other]) {
      if (!isInside(root.path, one)) continue;
      try {
        if (statSync(one).size > LARGEST_SHOWN) continue;
        const body = readFileSync(one);
        const type = TYPES[pictureEnding(body) ?? ''];
        if (type) return `data:${type};base64,${body.toString('base64')}`;
      } catch {
        // It is not there.
      }
    }
    return null;
  }

  // Moving

  inspect(folder: string): Chosen {
    const [from, to] = [this.#folder, folder];
    if (relative(from, to) === '') return 'same';
    const isNear = ({ path }: Root) =>
      relative(path, to) === '' || isInside(path, to) || isInside(to, path);
    if (this.#roots.some(isNear)) return 'overlapping';
    try {
      const names = readdirSync(folder);
      if (names.length === 0) return 'empty';
      const isOurs = names.includes(README) && hasOurReadme(join(folder, README));
      return isOurs ? 'notebook' : 'other';
    } catch (error) {
      if (isMissing(error)) return 'empty';
      throw error;
    }
  }

  /**
   * Take the notebook to another folder, where there may already be one. The old folder stays as it
   * is. Returns how many files had to get another name, because there was a different one.
   */
  async move(folder: string): Promise<number> {
    if (this.#isMoving) throw new Error('The notebook is already moving.');
    this.#isMoving = true;
    try {
      const { files, isWhole } = filesBelow(this.#folder, {
        wants: (path) => path !== README || !existsSync(join(folder, README)),
        skips: () => false,
      });
      const isThere = existsSync(this.#folder);
      if (isThere && !isWhole) throw new Error('Not all files of the notebook can be read now.');
      mkdirSync(folder, { recursive: true });
      let renamed = 0;
      for (const file of files.keys()) {
        if (await copyTo(this.#pathOf(file), join(folder, ...file.split('/')))) renamed += 1;
      }
      this.#settle(folder, false);
      introduce(folder);
      return renamed;
    } finally {
      this.#isMoving = false;
    }
  }

  /** Use a folder as it is, such as the one that was renamed, or a new one in place of a lost one. */
  use(folder: string, isUsual: boolean): void {
    mkdirSync(folder, { recursive: true });
    this.#settle(folder, isUsual);
    introduce(folder);
  }

  #settle(folder: string, isUsual: boolean): void {
    this.#own.unfollow();
    this.#own.path = folder;
    this.#isUsual = isUsual;
    this.#index.belongTo(folder);
    this.#own.problem = null;
    this.look([this.#own]);
  }
}

const isInside = (folder: string, path: string): boolean => {
  const way = relative(folder, path);
  return way !== '' && way.split(sep)[0] !== '..' && !isAbsolute(way);
};

const hasOurReadme = (path: string): boolean => {
  try {
    return readFileSync(path, 'utf8').includes('<!-- gloren: from here on');
  } catch {
    return false;
  }
};

interface Below {
  readonly files: Map<string, FoundFile>;
  /** Whether every folder could be read. */
  readonly isWhole: boolean;
}

interface Wanted {
  wants(path: string): boolean;
  skips(path: string): boolean;
  /** Throws when there are more. */
  readonly most?: number;
}
const IN_NOTEBOOK: Wanted = {
  wants: (path) => NOTE.test(path) && path !== README,
  skips: (path) => path === PICTURES || NOT_LOOKED_INTO.test(path),
};
const ELSEWHERE: Wanted = {
  wants: (path) => NOTE_ELSEWHERE.test(path) && !/(?:^|\/)\./.test(path),
  skips: (path) => NOT_LOOKED_INTO.test(path),
};

class TooMuch extends Error {
  override readonly message =
    'There is too much in this folder for a notebook. Choose one in it that has your notes.';
}

/** All files in a folder and below it, by their path from there, with `/`. */
function filesBelow(folder: string, { wants, skips, most }: Wanted): Below {
  const files: Below['files'] = new Map();
  let isWhole = true;
  let seen = 0;
  const go = (at: string, depth: number) => {
    let entries: ReturnType<typeof namesIn>;
    try {
      entries = namesIn(join(folder, at));
    } catch (error) {
      if (!isMissing(error)) isWhole = false;
      return;
    }
    seen += entries.length;
    if (most !== undefined && (files.size > most || seen > MOST_ENTRIES)) throw new TooMuch();
    for (const entry of entries) {
      const path = at ? `${at}/${entry.name}` : entry.name;
      try {
        // A file that is only in a cloud looks like a link here, and not in what follows.
        const real = entry.isSymbolicLink() ? lstatSync(join(folder, path)) : entry;
        if (real.isDirectory()) {
          if (depth < DEEPEST && !skips(path)) go(path, depth + 1);
        } else if (real.isFile() && UNFINISHED.test(entry.name)) {
          dropOld(join(folder, path));
        } else if (real.isFile() && wants(path)) {
          const { mtimeMs, size, birthtimeMs } = statSync(join(folder, path));
          files.set(path, { mtime: mtimeMs, size, madeAt: birthtimeMs || mtimeMs });
        }
      } catch (error) {
        if (error instanceof TooMuch) throw error;
        if (!isMissing(error)) isWhole = false;
      }
    }
  };
  go('', 0);
  if (most !== undefined && files.size > most) throw new TooMuch();
  return { files, isWhole };
}

const namesIn = (folder: string) => readdirSync(folder, { withFileTypes: true });

function dropOld(path: string): void {
  if (Date.now() - statSync(path).mtimeMs > UNFINISHED_MS) rmSync(path, { force: true });
}

// Writing

/** On Windows, a file cannot be replaced while another program looks at it, which is over soon. */
function retried<T>(action: () => T): T {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return action();
    } catch (error) {
      if (!BUSY.has(codeOf(error)) || attempt >= TRIES) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt);
    }
  }
}

/** Write a file beside another one, so that nobody ever sees a part of it, and then put it there. */
function publish(path: string, content: string | Uint8Array, put: (written: string) => void): void {
  mkdirSync(dirname(path), { recursive: true });
  const written = join(dirname(path), `.gloren-${randomUUID()}.tmp`);
  try {
    const handle = openSync(written, 'wx');
    try {
      writeFileSync(handle, content);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    put(written);
  } finally {
    rmSync(written, { force: true });
  }
}

const writeOver = (path: string, content: string): void =>
  publish(path, content, (written) => retried(() => renameSync(written, path)));

/** Returns whether it was written. Another file with this name stays as it is. */
function writeNew(path: string, content: string | Uint8Array): boolean {
  if (existsSync(path)) return false;
  try {
    publish(path, content, (written) => {
      try {
        linkSync(written, path);
      } catch (error) {
        if (codeOf(error) === 'EEXIST') throw error;
        // Not every drive has links.
        copyFileSync(written, path, constants.COPYFILE_EXCL);
      }
    });
    return true;
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false;
    throw error;
  }
}

/** Say in the folder what it is. */
function introduce(folder: string): void {
  const path = join(folder, README);
  if (writeNew(path, ABOUT_THIS_NOTEBOOK)) return;
  try {
    const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    if (FORMER_ABOUTS.has(hash(text, 16))) writeOver(path, ABOUT_THIS_NOTEBOOK);
  } catch {
    // It is only in the cloud, or another program holds it. No note has to wait for that.
  }
}

/** Copy a file, and see that it arrived. Returns whether it needed another name than it had. */
async function copyTo(from: string, to: string): Promise<boolean> {
  const content = await readFile(from);
  mkdirSync(dirname(to), { recursive: true });
  for (let number = 1; number < 1_000; number += 1) {
    const path = number === 1 ? to : to.replace(/(\.[^./\\]*)?$/, ` ${number}$1`);
    try {
      await copyFile(from, path, constants.COPYFILE_EXCL);
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw error;
    }
    if (content.equals(await readFile(path))) return number > 1;
  }
  throw new Error(`There is no room for ${to}.`);
}

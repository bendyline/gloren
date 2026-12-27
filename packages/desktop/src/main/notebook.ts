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
import type {
  FoundNotes,
  Note,
  NoteChanged,
  NoteLookup,
  NoteQuery,
  NotebookProblem,
  NotebookState,
  NotesFound,
} from '@bendyline/gloren';
import { type Content, type LoadedPicture, pictureEnding, writeContent } from './note-content.ts';
import {
  ABOUT_THIS_NOTEBOOK,
  type NewNote,
  type NoteEdit,
  editNote,
  newNote,
  placeOf,
  readNote,
} from './note-file.ts';
import {
  type FileState,
  NotebookIndex,
  type RememberedPage,
  nameOf,
  versionOf,
} from './notebook-index.ts';

const README = 'README.md';
const PICTURES = 'pictures';
const NOTE = /\.(?:md|markdown)$/i;
/** Files that Gloren is just writing, or was when the computer went off. */
const UNFINISHED = /^\.gloren-[\w-]+\.tmp$/;
const UNFINISHED_MS = 86_400_000;
const LARGEST_NOTE = 5_000_000;
const LARGEST_SHOWN = 20_000_000;
const DEEPEST = 16;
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
}

/** What has to go when a note does. Paths as the system knows them. */
export interface Removal {
  readonly notes: readonly string[];
  /** Pictures that no other note shows. */
  readonly pictures: readonly string[];
  readonly title: string;
  /** Whether the person wrote something in it. */
  readonly hasWords: boolean;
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
  #folder: string;
  #isUsual: boolean;
  readonly #index: NotebookIndex;
  readonly #wake: () => void;
  #isLookWanted = true;
  /** Files that changed, and still have to be read. */
  readonly #waiting = new Map<string, FileState & { readonly madeAt: number }>();
  #problem: NotebookProblem | null = null;
  /** Whether all files were there at the last look, so that what is not known is gone. */
  #isWhole = false;
  #isMoving = false;
  #watcher: FSWatcher | null = null;
  #timer: NodeJS.Timeout | undefined;

  /** `wake` is called when there is something to do. */
  constructor({ folder, isUsual, index }: NotebookPlace, wake: () => void = () => {}) {
    this.#folder = folder;
    this.#isUsual = isUsual;
    this.#index = new NotebookIndex(index, folder);
    this.#wake = wake;
  }

  close(): void {
    clearTimeout(this.#timer);
    this.#watcher?.close();
    this.#index.close();
  }

  get state(): NotebookState {
    const { size } = this.#index;
    return {
      folder: this.#folder,
      notes: size,
      waiting: this.#waiting.size,
      problem: this.#problem,
    };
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
    return this.#isWhole && !this.#isLookWanted && this.#waiting.size === 0;
  }

  // Following the folder

  /** Look at all files soon. Only those that changed are read. */
  look(): void {
    this.#isLookWanted = true;
    this.#wake();
  }

  /** Do one piece of what there is to do. Returns whether that was all. */
  work(): boolean {
    if (this.#isLookWanted) {
      this.#isLookWanted = false;
      this.#walk();
    } else {
      const [next] = this.#waiting;
      if (next) {
        this.#waiting.delete(next[0]);
        this.#read(...next);
      }
    }
    return !this.#isLookWanted && this.#waiting.size === 0;
  }

  #walk(): void {
    const known = this.#index.files();
    this.#waiting.clear();
    this.#isWhole = false;
    let isEmpty = false;
    try {
      isEmpty = readdirSync(this.#folder).length === 0;
    } catch (error) {
      const isNew = this.#isUsual && known.size === 0 && isMissing(error);
      this.#problem = isNew ? null : isMissing(error) ? 'missing' : 'unreadable';
      this.#isWhole = isNew;
      return;
    }
    // As where a drive or an account should be. Gloren itself never leaves it without a file.
    if (isEmpty && known.size > 0) {
      this.#problem = 'missing';
      return;
    }
    const { files, isWhole } = filesBelow(this.#folder, {
      wants: (path) => NOTE.test(path) && path !== README,
      skips: (path) => path === PICTURES || /(?:^|\/)(?:\.[^/]*|node_modules)$/.test(path),
    });
    for (const [path, state] of files) {
      const before = known.get(path);
      if (before?.mtime !== state.mtime || before.size !== state.size) {
        this.#waiting.set(path, state);
      }
    }
    this.#problem = isWhole ? null : 'unreadable';
    this.#isWhole = isWhole;
    if (isWhole) {
      for (const path of known.keys()) {
        // It may have come while this was looking.
        if (!files.has(path) && !existsSync(this.#pathOf(path))) this.#index.remove(path);
      }
    }
    this.#follow();
  }

  #read(file: string, state: FileState & { readonly madeAt: number }): void {
    try {
      this.#index.put(file, this.#textOf(file), state, state.madeAt);
    } catch (error) {
      if (isMissing(error)) this.#index.remove(file);
      else if (codeOf(error) || error instanceof TypeError) {
        // Another program holds it, it is only in a cloud that cannot be reached, or it is no text.
        this.#problem = 'unreadable';
        this.#isWhole = false;
      } else throw error;
    }
  }

  /** The system says that something changed. It does not say reliably what, so that only means to look. */
  #follow(): void {
    if (this.#watcher) return;
    try {
      const watcher = watch(this.#folder, { recursive: true }, (_event, name) => {
        if (name && UNFINISHED.test(nameOf(String(name).replaceAll(sep, '/')))) return;
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => this.look(), QUIET_MS);
      });
      this.#watcher = watcher;
      watcher.on('error', () => this.#unfollow());
    } catch {
      // Not every drive can say it. Then Gloren looks when its window comes to the front.
    }
  }

  #unfollow(): void {
    clearTimeout(this.#timer);
    this.#watcher?.close();
    this.#watcher = null;
  }

  // Files

  #pathOf(file: string): string {
    return join(this.#folder, ...file.split('/'));
  }

  #textOf(file: string): string {
    const path = this.#pathOf(file);
    if (statSync(path).size > LARGEST_NOTE) throw new TypeError('Too large for a note.');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  }

  /** Make the folder if this is the first note, but not where one should be. */
  #prepare(): void {
    if (this.#isMoving) throw new Error('The notebook is just moving. Try again in a moment.');
    if (this.#isLookWanted) {
      this.#isLookWanted = false;
      this.#walk();
    }
    if (this.#problem === 'missing') {
      throw new Error(`The folder of your notebook is not there: ${this.#folder}`);
    }
    mkdirSync(this.#folder, { recursive: true });
    writeNew(join(this.#folder, README), ABOUT_THIS_NOTEBOOK);
    this.#follow();
  }

  /** Read a file that was just written. */
  #take(file: string): void {
    const path = this.#pathOf(file);
    const { mtimeMs, size, birthtimeMs } = statSync(path);
    this.#index.put(file, this.#textOf(file), { mtime: mtimeMs, size }, birthtimeMs || mtimeMs);
    this.#waiting.delete(file);
  }

  // Notes

  find(query: NoteQuery): NotesFound {
    return this.#index.find(query);
  }

  lookUp(query: NoteLookup): Omit<FoundNotes, 'keeping'> {
    return { ...this.#index.lookUp(query), waiting: this.#waiting.size };
  }

  /** The note as it is now, whatever the index still says. */
  get(id: string): Note | null {
    const [file] = this.#index.filesOf(id);
    if (file === undefined) return null;
    try {
      this.#take(file);
    } catch (error) {
      if (!isMissing(error)) throw new Error(`Gloren cannot read ${this.#pathOf(file)}.`);
      if (this.#problem !== 'missing' && existsSync(this.#folder)) this.#index.remove(file);
      this.look();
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
    this.#prepare();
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

  /** What has to go with a note. Null when it is not there. */
  removal(id: string): Removal | null {
    const files = this.#index.filesOf(id);
    const note = this.#index.head(id);
    if (!note) return null;
    if (this.#isMoving) throw new Error('The notebook is just moving. Try again in a moment.');
    return {
      notes: files.map((file) => this.#pathOf(file)),
      pictures: this.isComplete
        ? this.#index
            .picturesOnlyIn(files)
            .map((name) => this.#pathOf(`${PICTURES}/${name}`))
            .filter((path) => existsSync(path))
        : [],
      title: note.title,
      hasWords: note.own !== '' || note.tags.length > 0,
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
    const beside = join(dirname(this.#pathOf(file)), path);
    // The note may have been moved, and then its way to the pictures leads elsewhere.
    for (const one of [beside, this.#pathOf(`${PICTURES}/${nameOf(name)}`)]) {
      if (!isInside(this.#folder, one)) continue;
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
    if (isInside(from, to) || isInside(to, from)) return 'overlapping';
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
      writeNew(join(folder, README), ABOUT_THIS_NOTEBOOK);
      return renamed;
    } finally {
      this.#isMoving = false;
    }
  }

  /** Use a folder as it is, such as the one that was renamed, or a new one in place of a lost one. */
  use(folder: string, isUsual: boolean): void {
    mkdirSync(folder, { recursive: true });
    this.#settle(folder, isUsual);
    writeNew(join(folder, README), ABOUT_THIS_NOTEBOOK);
  }

  #settle(folder: string, isUsual: boolean): void {
    this.#unfollow();
    this.#folder = folder;
    this.#isUsual = isUsual;
    this.#index.belongTo(folder);
    this.#problem = null;
    this.look();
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
  readonly files: Map<string, FileState & { readonly madeAt: number }>;
  /** Whether every folder could be read. */
  readonly isWhole: boolean;
}

/** All files in a folder and below it, by their path from there, with `/`. */
function filesBelow(
  folder: string,
  { wants, skips }: { wants(path: string): boolean; skips(path: string): boolean },
): Below {
  const files: Below['files'] = new Map();
  let isWhole = true;
  const go = (at: string, depth: number) => {
    let entries: ReturnType<typeof namesIn>;
    try {
      entries = namesIn(join(folder, at));
    } catch (error) {
      if (!isMissing(error)) isWhole = false;
      return;
    }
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
        if (!isMissing(error)) isWhole = false;
      }
    }
  };
  go('', 0);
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

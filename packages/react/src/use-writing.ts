import type { GlorenHost, Note } from '@bendyline/gloren';
import { useCallback, useEffect, useRef, useState } from 'react';

/** After the last key. */
const SAVE_AFTER_MS = 600;
const TRIES = 4;

/** The file has no empty lines around the text, so they make no difference. */
const isSame = (a: string, b: string): boolean => a.trim() === b.trim();

/** Change the tags of a note, whatever else happened to its file meanwhile. */
export async function changeTags(
  host: GlorenHost,
  note: Note,
  change: (tags: readonly string[]) => readonly string[],
): Promise<void> {
  let current = note;
  for (let tries = 0; tries < TRIES; tries += 1) {
    const changed = await host.changeNote(current.id, current.version, {
      tags: change(current.tags),
    });
    if (changed.kind === 'saved') return;
    current = changed.note;
  }
  throw new Error('The note keeps changing. Try again in a moment.');
}

export interface Writing {
  readonly text: string;
  write(text: string): void;
  /** Save now, and not in a moment. */
  save(): void;
  readonly isSaved: boolean;
  readonly failure: string | null;
  /** What somebody else wrote meanwhile, as another program or another computer. */
  readonly other: string | null;
  /** Decide which text it is then. */
  settle(text: string): void;
}

/**
 * What the person writes in a note. It saves by itself, and never over something that it did not
 * show: when the text changed elsewhere meanwhile, the person decides.
 */
export function useWriting(host: GlorenHost, note: Note): Writing {
  const { id } = note;
  const [text, setText] = useState(note.ownText);
  const [isSaved, setSaved] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [other, setOther] = useState<Note | null>(null);
  /** What the file has, as far as this knows. */
  const base = useRef({ text: note.ownText, version: note.version });
  const current = useRef(text);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const isSaving = useRef(false);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    // It looks once more when it is done.
    if (isSaving.current) return;
    isSaving.current = true;
    try {
      for (let tries = 0; tries < TRIES; tries += 1) {
        const ownText = current.current;
        if (isSame(ownText, base.current.text)) break;
        const changed = await host.changeNote(id, base.current.version, { ownText });
        const { version } = changed.note;
        if (changed.kind === 'saved') base.current = { text: ownText, version };
        // Something else in the file is different, such as a tag.
        else if (isSame(changed.note.ownText, base.current.text)) base.current.version = version;
        else return setOther(changed.note);
      }
      setSaved(isSame(current.current, base.current.text));
      setFailure(null);
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      isSaving.current = false;
    }
  }, [host, id]);

  // The file changed, by this or by somebody else.
  useEffect(() => {
    if (isSaving.current || note.version === base.current.version) return;
    const isUntouched = isSame(current.current, base.current.text);
    const isOurs = isSame(note.ownText, base.current.text);
    // What the person is writing stays, and saving it finds out about the other.
    if (!isUntouched && !isOurs) return;
    base.current = { text: note.ownText, version: note.version };
    if (isUntouched && !isOurs) {
      current.current = note.ownText;
      setText(note.ownText);
    }
  }, [note]);

  // What was written last goes with it when this closes.
  useEffect(() => {
    const leave = () => void save();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [save]);

  const write = (next: string) => {
    current.current = next;
    setText(next);
    setSaved(false);
    clearTimeout(timer.current);
    if (!other) timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  };
  return {
    text,
    write,
    save: () => void save(),
    isSaved,
    failure,
    other: other?.ownText ?? null,
    settle(next) {
      if (!other) return;
      base.current = { text: other.ownText, version: other.version };
      setOther(null);
      current.current = next;
      setText(next);
      void save();
    },
  };
}

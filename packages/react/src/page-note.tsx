import type { GlorenHost, NotebookState, PageNote, TabState } from '@bendyline/gloren';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from './icons.tsx';
import { NotebookTrouble, PageNoteCard } from './note-parts.tsx';
import { useData } from './use-data.ts';
import { TextButton } from './versions.tsx';

const NO_NOTEBOOK: NotebookState = { folder: '', notes: 0, waiting: 0, problem: null };

export const useNotebook = (host: GlorenHost): NotebookState =>
  useData(
    host,
    useCallback(() => host.getNotebook(), [host]),
    NO_NOTEBOOK,
  )[0];

/** What the notebook has about the page in front. */
export function usePageNote(
  host: GlorenHost,
  page: TabState | null,
  visible: boolean,
): PageNote | null {
  const [found, setFound] = useState<{ url: string; note: PageNote | null } | null>(null);
  const id = page?.id;
  const url = page?.url;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab may have the same address.
  useEffect(() => {
    if (!visible || !url) return;
    let current = true;
    const read = () => {
      host.getPageNote().then(
        (note) => current && setFound({ url, note }),
        () => {},
      );
    };
    read();
    const unsubscribe = host.onEvent(({ kind }) => kind === 'data' && read());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [host, visible, id, url]);
  return found?.url === url ? (found?.note ?? null) : null;
}

/** Hangs from the star: the note of the page in front. */
export function StarPanel({
  host,
  page,
  onNote,
  onClose,
}: {
  host: GlorenHost;
  page: TabState;
  /** Open the notebook with a note. */
  onNote: (id: string) => void;
  onClose: () => void;
}) {
  const self = useRef<HTMLElement>(null);
  const found = usePageNote(host, page, true);
  const { folder, problem } = useNotebook(host);
  const note = found?.note ?? null;

  useEffect(() => {
    const press = ({ target }: PointerEvent) => {
      const isStar = target instanceof Element && target.closest('[data-star]');
      if (!isStar && !self.current?.contains(target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
      void host.focusPage();
    };
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('keydown', key);
    };
  }, [host, onClose]);

  return (
    <section ref={self} className="gl-star-panel" aria-label="In your notebook">
      <header>
        <h2>In your notebook</h2>
        <IconButton name="close" label="Close" onClick={onClose} />
      </header>
      {problem && <NotebookTrouble host={host} problem={problem} folder={folder} />}
      {note ? (
        <PageNoteCard
          key={note.id}
          host={host}
          note={note}
          saving={found?.saving ?? false}
          onlyLink={found?.onlyLink ?? null}
          autoFocus
        />
      ) : (
        !problem && <p className="gl-quiet">Reading the page…</p>
      )}
      {note && (
        <footer>
          <TextButton onClick={() => onNote(note.id)}>Open in the notebook</TextButton>
          <TextButton
            onClick={async () => {
              if (await host.removeNote(note.id).catch(() => false)) onClose();
            }}
          >
            Remove
          </TextButton>
        </footer>
      )}
    </section>
  );
}

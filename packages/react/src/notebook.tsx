import {
  type Counted,
  type GlorenHost,
  NOTE_KINDS,
  type Note,
  type NoteHead,
  type NoteKind,
  type NotesFound,
} from '@bendyline/gloren';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { IconButton } from './icons.tsx';
import { NotebookTrouble, OwnWords, Tags, aboutNote, whenInText } from './note-parts.tsx';
import { PageLink } from './page-link.tsx';
import { useNotebook } from './page-note.tsx';
import { countOf, dayOf } from './text.ts';
import { useData } from './use-data.ts';
import { TextButton } from './versions.tsx';

/** It understands all of Markdown, which is a lot to load. */
const NoteText = lazy(() => import('./note-text.tsx'));

const AT_ONCE = 50;
const NOTHING: NotesFound = { notes: [], total: 0, tags: [], sites: [] };
const KINDS: Readonly<Record<NoteKind, string>> = {
  post: 'Posts',
  page: 'Pages',
  note: 'Your own notes',
};

/** What the person liked, remembered and wrote: a list, and beside it one note. */
export function NotebookPage({
  host,
  asked,
  onAsked,
}: {
  host: GlorenHost;
  /** The note to show at first. */
  asked: string | null;
  onAsked: () => void;
}) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<NoteKind | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(asked);
  const [isNew, setNew] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [more, setMore] = useState<readonly NoteHead[]>([]);
  const state = useNotebook(host);
  useEffect(() => {
    if (!asked) return;
    setChosen(asked);
    setNew(false);
    onAsked();
  }, [asked, onAsked]);

  const load = useCallback(() => {
    setMore([]);
    return host.findNotes({ search, kind, tag, site, skip: 0 });
  }, [host, search, kind, tag, site]);
  const [found] = useData<NotesFound>(host, load, NOTHING);
  const notes = [...found.notes, ...more];
  const isFiltered = !!(search.trim() || kind || tag || site);

  const show = (id: string | null) => {
    setChosen(id);
    setNew(false);
  };
  const add = () => {
    setFailure(null);
    host.addNote().then(
      (id) => {
        setChosen(id);
        setNew(true);
      },
      (error: Error) => setFailure(error.message),
    );
  };
  const select = (
    label: string,
    everything: string,
    value: string | null,
    choices: readonly Counted[],
    choose: (name: string | null) => void,
  ) =>
    (choices.length > 0 || value !== null) && (
      <select
        className="gl-input"
        aria-label={label}
        value={value ?? ''}
        onChange={({ currentTarget }) => choose(currentTarget.value || null)}
      >
        <option value="">{everything}</option>
        {choices.map(({ name, count }) => (
          <option key={name} value={name}>
            {name} ({count.toLocaleString()})
          </option>
        ))}
        {value !== null && !choices.some(({ name }) => name === value) && (
          <option value={value}>{value}</option>
        )}
      </select>
    );

  return (
    <div className="gl-notebook" data-chosen={chosen !== null || undefined}>
      <section className="gl-notes" aria-label="Notes">
        <div className="gl-notes-head">
          <h1>Notebook</h1>
          <button type="button" className="gl-button" onClick={add}>
            New note
          </button>
        </div>
        <input
          type="search"
          className="gl-input"
          aria-label="Search the notebook"
          placeholder="Search the notebook"
          value={search}
          onChange={({ currentTarget }) => setSearch(currentTarget.value)}
        />
        <div className="gl-notes-filter">
          <select
            className="gl-input"
            aria-label="Kind"
            value={kind ?? ''}
            onChange={({ currentTarget: { value } }) =>
              setKind(NOTE_KINDS.find((name) => name === value) ?? null)
            }
          >
            <option value="">Everything</option>
            {NOTE_KINDS.map((name) => (
              <option key={name} value={name}>
                {KINDS[name]}
              </option>
            ))}
          </select>
          {select('Tag', 'All tags', tag, found.tags, setTag)}
          {select('Site', 'All sites', site, found.sites, setSite)}
        </div>
        {failure && (
          <p className="gl-failure" role="alert">
            {failure}
          </p>
        )}
        {state.problem && (
          <NotebookTrouble host={host} problem={state.problem} folder={state.folder} />
        )}
        {state.waiting > 0 && (
          <p className="gl-quiet">Gloren still reads {countOf(state.waiting, 'note')}.</p>
        )}
        {notes.length === 0 && !state.problem && state.waiting === 0 && (
          <p className="gl-quiet">
            {isFiltered
              ? 'No note fits this.'
              : 'Nothing yet. The star in the address bar puts a page here. So does a Like on X, after Gloren asked you once.'}
          </p>
        )}
        <ul className="gl-list">
          {notes.map((note) => (
            <li key={note.id}>
              <NoteRow note={note} isChosen={note.id === chosen} onChoose={() => show(note.id)} />
            </li>
          ))}
        </ul>
        {notes.length < found.total && notes.length >= AT_ONCE && (
          <button
            type="button"
            className="gl-button"
            onClick={async () => {
              const next = { search, kind, tag, site, skip: notes.length };
              setMore([...more, ...(await host.findNotes(next)).notes]);
            }}
          >
            Show more
          </button>
        )}
      </section>
      {chosen !== null && (
        <NoteView key={chosen} host={host} id={chosen} isNew={isNew} onClose={() => show(null)} />
      )}
    </div>
  );
}

function NoteRow({
  note,
  isChosen,
  onChoose,
}: {
  note: NoteHead;
  isChosen: boolean;
  onChoose: () => void;
}) {
  const about = aboutNote(note);
  const words = note.own || (note.kind === 'post' ? '' : note.saved);
  return (
    <button
      type="button"
      className="gl-note-row"
      aria-current={isChosen || undefined}
      onClick={onChoose}
    >
      <span className="gl-note-title">{note.title}</span>
      {words && (
        <span className="gl-note-words" data-own={note.own !== '' || undefined}>
          {words}
        </span>
      )}
      <span className="gl-note-about">
        {[...about.slice(0, 2), dayOf(note.savedAt)].map((part) => (
          <span key={part}>{part}</span>
        ))}
        {note.tags.map((tag) => (
          <span key={`#${tag}`} className="gl-tag">
            {tag}
          </span>
        ))}
      </span>
    </button>
  );
}

function NoteView({
  host,
  id,
  isNew,
  onClose,
}: {
  host: GlorenHost;
  id: string;
  isNew: boolean;
  onClose: () => void;
}) {
  const load = useCallback(
    () => host.getNote(id).then((note) => ({ note, isThere: note !== null })),
    [host, id],
  );
  const [{ note, isThere }] = useData<{ note: Note | null; isThere: boolean }>(host, load, {
    note: null,
    isThere: true,
  });
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = (work: Promise<unknown>) => {
    setFailure(null);
    work.catch((error: Error) => setFailure(error.message));
  };
  const tools = (
    <div className="gl-note-tools">
      <IconButton name="close" label="Close this note" onClick={onClose} />
    </div>
  );
  if (!note) {
    return (
      <article className="gl-note" aria-label="Note">
        {tools}
        {!isThere && <p className="gl-quiet">This note is not there any more.</p>}
      </article>
    );
  }
  const { source, site, savedText, copies, rememberedAt, likedAt, unlikedAt } = note;
  const when = [
    rememberedAt && `Remembered ${whenInText(rememberedAt)}`,
    likedAt && `Liked ${whenInText(likedAt)}`,
    unlikedAt && `Like taken back ${whenInText(unlikedAt)}`,
  ].filter((part): part is string => !!part);
  return (
    <article className="gl-note" aria-label={note.title}>
      {tools}
      {note.kind === 'note' ? (
        <Title host={host} note={note} autoFocus={isNew} onFailure={setFailure} />
      ) : (
        <h2 className="gl-note-heading">{note.title}</h2>
      )}
      <p className="gl-note-about">
        {[...aboutNote(note), ...when].map((part) => (
          <span key={part}>{part}</span>
        ))}
        {source && (
          <PageLink host={host} url={source} className="gl-text-button">
            Open {note.kind === 'post' ? 'the post' : 'the page'}
          </PageLink>
        )}
      </p>
      <OwnWords host={host} note={note} />
      <Tags host={host} note={note} />
      {source && (
        <section className="gl-note-saved" aria-label={`Saved from ${site}`}>
          <h3>Saved from {site}</h3>
          {savedText === null ? (
            <p className="gl-quiet">
              Only the link is kept. To save its text, open the page and click the star.
            </p>
          ) : (
            <Suspense fallback={null}>
              <NoteText host={host} id={note.id} text={savedText} />
            </Suspense>
          )}
        </section>
      )}
      {copies.length > 0 && (
        <p className="gl-quiet">
          There {copies.length === 1 ? 'is another file' : 'are other files'} for this note, as a
          sync service makes them when two computers change one: {copies.join(', ')}
        </p>
      )}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      <footer className="gl-version-tools">
        <TextButton onClick={() => attempt(host.showNoteFile(note.id))}>Show the file</TextButton>
        <TextButton
          onClick={() => attempt(host.removeNote(note.id).then((isGone) => isGone && onClose()))}
        >
          Remove
        </TextButton>
      </footer>
    </article>
  );
}

/** What the person calls a note of their own. Its file has the same name. */
function Title({
  host,
  note,
  autoFocus,
  onFailure,
}: {
  host: GlorenHost;
  note: Note;
  autoFocus: boolean;
  onFailure: (failure: string | null) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const save = async () => {
    const title = typed?.trim();
    if (!title || title === note.title) return setTyped(null);
    try {
      const { id, version } = note;
      const changed = await host.changeNote(id, version, { title });
      if (changed.kind === 'other') await host.changeNote(id, changed.note.version, { title });
      onFailure(null);
      setTyped(null);
    } catch (error) {
      onFailure((error as Error).message);
    }
  };
  return (
    <input
      className="gl-note-heading"
      aria-label="Title"
      // biome-ignore lint/a11y/noAutofocus: a new note begins with its title.
      autoFocus={autoFocus}
      onFocus={({ currentTarget }) => autoFocus && currentTarget.select()}
      maxLength={300}
      value={typed ?? note.title}
      onChange={({ currentTarget }) => setTyped(currentTarget.value)}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
      }}
    />
  );
}

/** What the settings say about the notebook. */
export function NotebookSettings({ host }: { host: GlorenHost }) {
  const { folder, notes, problem } = useNotebook(host);
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = (work: Promise<unknown>) => {
    setFailure(null);
    work.catch((error: Error) => setFailure(error.message));
  };
  return (
    <section>
      <h2>Notebook</h2>
      <p className="gl-quiet">
        What you remember and like goes here, with what you write about it. It is a folder with
        Markdown files, which any program can read. Put it into a folder that OneDrive, iCloud or
        the like keeps in step, and you have it on your other computers, too.
      </p>
      <dl className="gl-facts gl-notebook-place">
        <dt>Folder</dt>
        <dd>{folder}</dd>
        <dt>Notes</dt>
        <dd>{notes.toLocaleString()}</dd>
      </dl>
      {problem && <NotebookTrouble host={host} problem={problem} folder={folder} />}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      <button type="button" className="gl-button" onClick={() => attempt(host.showNoteFile(null))}>
        Show the folder
      </button>
      <button type="button" className="gl-button" onClick={() => attempt(host.moveNotebook())}>
        Move…
      </button>
    </section>
  );
}

import type { Counted, GlorenHost, Note, NoteHead, NoteKind, NotesFound } from '@bendyline/gloren';
import { type ReactNode, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { IconButton } from './icons.tsx';
import { AddFolder, FolderCardOf, FolderSettings, labelsOf } from './note-folders.tsx';
import { MeaningOffer, MeaningSettings } from './note-meaning.tsx';
import { NotebookTrouble, OwnWords, Tags, whenInText } from './note-parts.tsx';
import { PageLink } from './page-link.tsx';
import { useNotebook } from './page-note.tsx';
import { By, PersonCard, labelOf } from './person.tsx';
import { countOf, dayOf } from './text.ts';
import { useData } from './use-data.ts';
import { TextButton } from './versions.tsx';

/** It understands all of Markdown, which is a lot to load. */
const NoteText = lazy(() => import('./note-text.tsx'));

const AT_ONCE = 50;
/** So few that the person may have hoped for more. */
const FEW = 5;
const NOTHING: NotesFound = {
  ...{ notes: [], total: 0, kinds: [], tags: [], sites: [], people: [], folders: [] },
};
/** What the person chose or wrote. Who wrote the rest is not a kind to them, but a way to it. */
type ChosenKind = Exclude<NoteKind, 'person'>;
export const KINDS: Readonly<Record<ChosenKind, string>> = {
  post: 'Posts',
  page: 'Pages',
  note: 'Your own notes',
};
export const KIND_NAMES = Object.keys(KINDS) as readonly ChosenKind[];

/** The notes that something finds, as far as they are shown. */
export function useNotes(host: GlorenHost, find: (skip: number) => Promise<NotesFound>) {
  const [more, setMore] = useState<readonly NoteHead[]>([]);
  const load = useCallback(() => {
    setMore([]);
    return find(0);
  }, [find]);
  const [found] = useData<NotesFound>(host, load, NOTHING);
  const notes = [...found.notes, ...more];
  const hasMore = notes.length < found.total && notes.length >= AT_ONCE;
  return {
    found,
    isLoaded: found !== NOTHING,
    notes,
    /** Null when these are all. */
    showMore: hasMore ? async () => setMore([...more, ...(await find(notes.length)).notes]) : null,
  };
}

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
  const [kind, setKind] = useState<ChosenKind | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(asked);
  const [isNew, setNew] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!asked) return;
    setChosen(asked);
    setNew(false);
    onAsked();
  }, [asked, onAsked]);

  const find = useCallback(
    (skip: number) => host.findNotes({ search, kind, tag, site, person, folder, skip }),
    [host, search, kind, tag, site, person, folder],
  );
  const { found, ...list } = useNotes(host, find);

  const show = (id: string | null) => {
    setChosen(id);
    setNew(false);
  };
  const startOver = () => {
    setSearch('');
    setKind(null);
    setTag(null);
    setSite(null);
    setPerson(null);
    setFolder(null);
    show(null);
  };
  /** All that is from somebody, whatever was looked for before. */
  const showPerson = (id: string) => {
    startOver();
    setPerson(id);
  };
  const showFolder = (id: string) => {
    startOver();
    setFolder(id);
  };
  const add = () => {
    setFailure(null);
    // In the folder that the person looks at.
    host.addNote(folder).then(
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
    choices: readonly (Counted & { readonly value?: string })[],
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
        {choices.map(({ name, count, value = name }) => (
          <option key={value} value={value}>
            {name} ({count.toLocaleString()})
          </option>
        ))}
        {value !== null && !choices.some((one) => (one.value ?? one.name) === value) && (
          <option value={value}>{value}</option>
        )}
      </select>
    );

  return (
    <div className="gl-notebook" data-chosen={chosen !== null || undefined}>
      <section className="gl-notes" aria-label="Notes">
        <div className="gl-notes-head">
          <h1>Notebook</h1>
          <div className="gl-notes-add">
            <button type="button" className="gl-button" onClick={add}>
              New note
            </button>
            <AddFolder host={host} onAdded={showFolder} />
          </div>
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
              setKind(KIND_NAMES.find((name) => name === value) ?? null)
            }
          >
            <option value="">Everything</option>
            {KIND_NAMES.map((name) => (
              <option key={name} value={name}>
                {KINDS[name]}
              </option>
            ))}
          </select>
          {select('Folder', 'All folders', folder, labelsOf(found.folders), setFolder)}
          {select('Tag', 'All tags', tag, found.tags, setTag)}
          {select('Site', 'All sites', site, found.sites, setSite)}
          {select(
            'Person',
            'Everybody',
            person,
            found.people.map((one) => ({ ...one, name: labelOf(one), value: one.id })),
            (id) => (id === null ? setPerson(null) : showPerson(id)),
          )}
        </div>
        {failure && (
          <p className="gl-failure" role="alert">
            {failure}
          </p>
        )}
        {person !== null && list.isLoaded && (
          <PersonCard
            key={person}
            host={host}
            id={person}
            notes={list.notes}
            total={found.total}
            onGone={() => setPerson(null)}
          />
        )}
        {folder !== null && <FolderCardOf host={host} id={folder} onGone={() => setFolder(null)} />}
        <NoteList
          host={host}
          {...list}
          isFiltered={!!(search.trim() || kind || tag || site || person || folder)}
          search={search}
          folder={folder}
          site={site}
          person={person}
          chosen={chosen}
          onChoose={show}
          onPerson={showPerson}
        />
      </section>
      {chosen !== null && (
        <NoteView
          key={chosen}
          host={host}
          id={chosen}
          isNew={isNew}
          onPerson={showPerson}
          onClose={() => show(null)}
        >
          <div className="gl-note-tools">
            <IconButton name="close" label="Close this note" onClick={() => show(null)} />
          </div>
        </NoteView>
      )}
    </div>
  );
}

/** Notes, or why there are none. */
export function NoteList({
  host,
  notes,
  isLoaded,
  isFiltered,
  search,
  showMore,
  site,
  person,
  folder: inFolder,
  chosen = null,
  here = null,
  onChoose,
  onPerson,
}: {
  host: GlorenHost;
  notes: readonly NoteHead[];
  isLoaded: boolean;
  /** These are not all notes. */
  isFiltered: boolean;
  /** What the person looks for in them. */
  search: string;
  showMore: (() => void) | null;
  /** All are from this site, so none has to say it. */
  site: string | null;
  /** All are by them, as in `NoteHead.person`. */
  person: string | null;
  /** All are in this one, as in `CountedFolder.id`. */
  folder: string | null;
  chosen?: string | null;
  /** The note of the page in front. */
  here?: string | null;
  onChoose: (id: string) => void;
  /** One of them is about somebody. */
  onPerson: (id: string) => void;
}) {
  const { folder, problem, waiting } = useNotebook(host);
  return (
    <>
      {problem && <NotebookTrouble host={host} problem={problem} folder={folder} />}
      {waiting > 0 && <p className="gl-quiet">Gloren still reads {countOf(waiting, 'note')}.</p>}
      {isLoaded && notes.length === 0 && !problem && waiting === 0 && (
        <p className="gl-quiet">
          {isFiltered
            ? 'No note fits this.'
            : 'Nothing yet. The star in the address bar puts a page here. So does a Like on X, after Gloren asked you once.'}
        </p>
      )}
      <ul className="gl-list">
        {notes.map((note) => (
          <li key={note.id}>
            <NoteRow
              host={host}
              note={note}
              site={site}
              isTheirs={person !== null}
              saysFolder={inFolder === null}
              isChosen={note.id === chosen}
              isHere={note.id === here}
              onChoose={() => (note.kind === 'person' ? onPerson : onChoose)(note.id)}
            />
          </li>
        ))}
      </ul>
      {showMore && (
        <button type="button" className="gl-button" onClick={showMore}>
          Show more
        </button>
      )}
      {isLoaded && search.trim() && notes.length < FEW && <MeaningOffer host={host} />}
    </>
  );
}

function NoteRow({
  host,
  note,
  site,
  isTheirs,
  saysFolder,
  isChosen,
  isHere,
  onChoose,
}: {
  host: GlorenHost;
  note: NoteHead;
  site: string | null;
  /** It is in a list of what one person wrote, so it does not say who that is. */
  isTheirs: boolean;
  saysFolder: boolean;
  isChosen: boolean;
  isHere: boolean;
  onChoose: () => void;
}) {
  const isPerson = note.kind === 'person';
  const about = [
    saysFolder && note.folder,
    !isTheirs && note.site !== site && note.site,
    !isPerson && dayOf(note.savedAt),
  ].filter((part): part is string => !!part);
  const words = note.own || (note.kind === 'post' || isPerson ? '' : note.saved);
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
        {isHere && <strong>This page</strong>}
        {!isTheirs && <By host={host} note={note} />}
        {about.map((part) => (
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

/** One note, to read and to write in. */
export function NoteView({
  host,
  id,
  isNew,
  onPerson,
  onClose,
  children,
}: {
  host: GlorenHost;
  id: string;
  isNew: boolean;
  /** Show all that is from whoever wrote it, as in `NoteHead.person`. */
  onPerson: (id: string) => void;
  /** After it was removed. */
  onClose: () => void;
  /** What is above the note. */
  children?: ReactNode;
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
  if (!note) {
    return (
      <article className="gl-note" aria-label="Note">
        {children}
        {!isThere && <p className="gl-quiet">This note is not there now.</p>}
      </article>
    );
  }
  const { source, site, savedText, copies, person, folder } = note;
  const { publishedAt, rememberedAt, likedAt, unlikedAt } = note;
  const about = [
    folder && `In ${folder}`,
    site,
    publishedAt && dayOf(publishedAt),
    rememberedAt && `Remembered ${whenInText(rememberedAt)}`,
    likedAt && `Liked ${whenInText(likedAt)}`,
    unlikedAt && `Like taken back ${whenInText(unlikedAt)}`,
  ].filter((part): part is string => !!part);
  return (
    <article className="gl-note" aria-label={note.title}>
      {children}
      {note.kind === 'note' ? (
        <Title host={host} note={note} autoFocus={isNew} onFailure={setFailure} />
      ) : (
        <h2 className="gl-note-heading">{note.title}</h2>
      )}
      <p className="gl-note-about">
        {person ? (
          <button
            type="button"
            className="gl-text-button"
            title="All that is from them"
            onClick={() => onPerson(person)}
          >
            <By host={host} note={note} />
          </button>
        ) : (
          <By host={host} note={note} />
        )}
        {about.map((part) => (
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
      {source && note.kind === 'note' && savedText === null && (
        <p className="gl-quiet">
          Another program saved this from {site}. So for AI, others wrote it, and it does not go
          into drafts by itself.
        </p>
      )}
      {source && (note.kind !== 'note' || savedText !== null) && (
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
export function NotebookSettings({ host, onAi }: { host: GlorenHost; onAi: () => void }) {
  return (
    <>
      <PlaceSettings host={host} />
      <MeaningSettings host={host} onAi={onAi} />
      <FolderSettings host={host} />
    </>
  );
}

function PlaceSettings({ host }: { host: GlorenHost }) {
  const { folder, notes, problem, folders } = useNotebook(host);
  const elsewhere = folders.reduce((sum, { notes }) => sum + notes, 0);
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
        <dd>{Math.max(0, notes - elsewhere).toLocaleString()}</dd>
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

import {
  type Counted,
  type GlorenHost,
  type NoteQuery,
  type NotesFound,
  type TabState,
  isWebUrl,
  siteName,
} from '@bendyline/gloren';
import { useCallback, useState } from 'react';
import { Icon, IconButton } from './icons.tsx';
import { FolderCardOf, labelsOf } from './note-folders.tsx';
import { KINDS, KIND_NAMES, NoteList, NoteView, useNotes } from './notebook.tsx';
import { usePageNote } from './page-note.tsx';
import { PersonCard, labelOf } from './person.tsx';

/** The site of the page in front, whichever that is. Other places stay as the person goes on. */
const HERE = 'here';
const ALL = 'all';

/** What to look for in a place, such as `site:lamps.example`. */
export function queryOf(
  place: string,
): Pick<NoteQuery, 'kind' | 'tag' | 'site' | 'person' | 'folder'> {
  const [, part, name = ''] = /^(kind|tag|site|person|folder):(.+)$/s.exec(place) ?? [];
  return {
    kind: (part === 'kind' && KIND_NAMES.find((kind) => kind === name)) || null,
    tag: part === 'tag' ? name : null,
    site: part === 'site' ? name : null,
    person: part === 'person' ? name : null,
    folder: part === 'folder' ? name : null,
  };
}

const countIn = (counted: readonly Counted[], name: string): number =>
  counted.find((one) => one.name === name)?.count ?? 0;

/**
 * The notebook beside the page. It starts with what is from the site in front, and goes along with
 * the person to other sites until they choose another place in it.
 */
export function NotebookPane({
  host,
  tab,
  onClose,
  onNote,
}: {
  host: GlorenHost;
  tab: TabState | null;
  onClose: () => void;
  /** Open the whole notebook with a note. */
  onNote: (id: string) => void;
}) {
  const [place, setPlace] = useState(HERE);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<{ id: string; isNew: boolean } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const page = tab && !tab.internal && !tab.problem && isWebUrl(tab.url) ? tab : null;
  const site = page && siteName(page.url);
  const follows = place === HERE;

  const find = useCallback(
    async (skip: number) => {
      const all = { ...queryOf(place), search, skip };
      if (!follows || !site) return host.findNotes(all);
      const found = await host.findNotes({ ...all, site });
      return countIn(found.sites, site) > 0 ? found : host.findNotes(all);
    },
    [host, place, follows, site, search],
  );
  const { found, ...list } = useNotes(host, find);
  const isSiteNew = follows && !!site && list.isLoaded && countIn(found.sites, site) === 0;
  const { site: chosenSite, person, folder } = queryOf(place);
  const onlySite = follows && !isSiteNew ? site : chosenSite;

  const pageNote = usePageNote(host, page, true);
  const here = pageNote?.note ?? null;
  const first = follows && !search.trim() ? here : null;
  const notes = first ? [first, ...list.notes.filter(({ id }) => id !== first.id)] : list.notes;

  const go = (next: string) => {
    setPlace(next);
    setOpen(null);
  };
  /** All that is from somebody, whatever was looked for before. */
  const showPerson = (id: string) => {
    go(`person:${id}`);
    setSearch('');
  };
  const add = () => {
    setFailure(null);
    host.addNote(folder).then(
      (id) => {
        setOpen({ id, isNew: true });
        // It is from no site. Back leads to a list that has it.
        if (place !== ALL && folder === null) setPlace('kind:note');
        setSearch('');
      },
      (error: Error) => setFailure(error.message),
    );
  };
  return (
    <>
      <header className="gl-side-head">
        {open && <IconButton name="back" label="Back to the list" onClick={() => setOpen(null)} />}
        <h2>Notebook</h2>
        <IconButton name="plus" label="New note" onClick={add} />
        <IconButton
          name="expand"
          label="Open the whole notebook"
          onClick={() => (open ? onNote(open.id) : host.run('notebook'))}
        />
        <IconButton name="close" label="Close notebook" onClick={onClose} />
      </header>
      <div className="gl-places">
        <Contents found={found} site={site} place={place} onPlace={go} />
        <input
          type="search"
          className="gl-input"
          aria-label="Search here"
          placeholder="Search here"
          value={search}
          onChange={({ currentTarget }) => {
            setSearch(currentTarget.value);
            setOpen(null);
          }}
        />
      </div>
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      {open ? (
        <NoteView
          key={open.id}
          host={host}
          id={open.id}
          isNew={open.isNew}
          onPerson={showPerson}
          onClose={() => setOpen(null)}
        />
      ) : (
        <section className="gl-notes" aria-label="Notes">
          {follows && pageNote && !here && (
            <button type="button" className="gl-tool" onClick={() => void host.run('remember')}>
              <Icon name="star" />
              <span>Remember this page</span>
            </button>
          )}
          {isSiteNew && notes.length > 0 && (
            <p className="gl-quiet">Nothing from {site} yet. Here is the rest.</p>
          )}
          {person !== null && list.isLoaded && (
            <PersonCard
              key={person}
              host={host}
              id={person}
              notes={notes}
              total={found.total}
              onGone={() => go(ALL)}
            />
          )}
          {folder !== null && <FolderCardOf host={host} id={folder} onGone={() => go(ALL)} />}
          <NoteList
            host={host}
            {...list}
            notes={notes}
            isFiltered={!!search.trim() || !(follows || place === ALL)}
            search={search}
            site={onlySite}
            person={person}
            folder={folder}
            here={here?.id ?? null}
            onChoose={(id) => setOpen({ id, isNew: false })}
            onPerson={showPerson}
          />
        </section>
      )}
    </>
  );
}

/** The table of contents: what is in the notebook, and how much of each. */
function Contents({
  found: { kinds, tags, sites, people, folders },
  site,
  place,
  onPlace,
}: {
  found: NotesFound;
  /** The site in front. */
  site: string | null;
  place: string;
  onPlace: (place: string) => void;
}) {
  const option = (value: string, name: string, count: number) => (
    <option key={value} value={value}>
      {name} ({count.toLocaleString()})
    </option>
  );
  const { tag, site: chosenSite, person } = queryOf(place);
  const total = kinds.reduce((sum, { count }) => sum + count, 0);
  return (
    <select
      className="gl-input"
      aria-label="Table of contents"
      value={place === HERE && !site ? ALL : place}
      onChange={({ currentTarget }) => onPlace(currentTarget.value)}
    >
      {site && option(HERE, `This site: ${site}`, countIn(sites, site))}
      {option(ALL, 'Everything', total)}
      <optgroup label="Kinds">
        {KIND_NAMES.map((kind) => option(`kind:${kind}`, KINDS[kind], countIn(kinds, kind)))}
      </optgroup>
      {folders.length > 0 && (
        <optgroup label="Folders">
          {labelsOf(folders).map(({ value, name, count }) =>
            option(`folder:${value}`, name, count),
          )}
        </optgroup>
      )}
      {(sites.length > 0 || chosenSite) && (
        <optgroup label="Sites">
          {withChosen(sites, chosenSite).map(({ name, count }) =>
            option(`site:${name}`, name, count),
          )}
        </optgroup>
      )}
      {(people.length > 0 || person) && (
        <optgroup label="People">
          {people.map((one) => option(`person:${one.id}`, labelOf(one), one.count))}
          {person && !people.some(({ id }) => id === person) && (
            <option value={place}>{person.split('/').at(-1)}</option>
          )}
        </optgroup>
      )}
      {(tags.length > 0 || tag) && (
        <optgroup label="Tags">
          {withChosen(tags, tag).map(({ name, count }) => option(`tag:${name}`, name, count))}
        </optgroup>
      )}
    </select>
  );
}

/** What the person is looking at stays in the list, also when its last note is gone. */
const withChosen = (counted: readonly Counted[], chosen: string | null): readonly Counted[] =>
  chosen === null || counted.some(({ name }) => name === chosen)
    ? counted
    : [...counted, { name: chosen, count: 0 }];

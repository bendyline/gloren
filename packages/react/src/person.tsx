import type { CountedPerson, GlorenHost, Note, NoteHead } from '@bendyline/gloren';
import { useCallback, useEffect, useState } from 'react';
import { OwnWords, Tags } from './note-parts.tsx';
import { PageLink } from './page-link.tsx';
import { countOf } from './text.ts';
import { useData } from './use-data.ts';
import { TextButton } from './versions.tsx';

// Who wrote what is in the notebook.

/** Many notes show the same one. A picture's name says what is in it, so it is never another one. */
const faces = new Map<string, Promise<string | null>>();
function loadFace(host: GlorenHost, person: string, face: string): Promise<string | null> {
  const key = `${person} ${face}`;
  const known = faces.get(key);
  if (known) return known;
  const loading = host.getNotePicture(person, face).catch(() => null);
  faces.set(key, loading);
  void loading.then((picture) => picture ?? faces.delete(key));
  return loading;
}

const firstLetter = (name: string): string =>
  (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '?').toUpperCase();

/** Somebody's picture, or their first letter. Their name stands beside it. */
export function Face({
  host,
  person,
  face,
  name,
}: {
  host: GlorenHost;
  person: string | null;
  face: string | null;
  name: string;
}) {
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setPicture(null);
    if (person && face) {
      void loadFace(host, person, face).then((found) => current && setPicture(found));
    }
    return () => {
      current = false;
    };
  }, [host, person, face]);
  return picture ? (
    <img className="gl-face" src={picture} alt="" />
  ) : (
    <span className="gl-face" aria-hidden>
      {firstLetter(name)}
    </span>
  );
}

/** Who wrote a note. On a site with posts, people know each other by the name in an address. */
export function By({ host, note }: { host: GlorenHost; note: NoteHead }) {
  const { kind, author, name, person, face } = note;
  const says = author && kind !== 'page' ? `@${author}` : (name ?? author);
  if (!says) return null;
  return (
    <span className="gl-by">
      {kind !== 'page' && <Face host={host} person={person} face={face} name={name ?? says} />}
      <span>{says}</span>
    </span>
  );
}

/** As in a list of people, where two can have the same name. */
export function labelOf({ name, author, site }: CountedPerson): string {
  const called = name === author ? name : `${name} (${author})`;
  return site ? `${called}, ${site}` : called;
}

/** Somebody who wrote what is in the notebook, above all that is from them. */
export function PersonCard({
  host,
  id,
  notes,
  total,
  onGone,
}: {
  host: GlorenHost;
  /** As in `NoteHead.person`. */
  id: string;
  /** What is from them. */
  notes: readonly NoteHead[];
  total: number;
  /** The note about them was removed, and there is nothing else. */
  onGone: () => void;
}) {
  const load = useCallback(() => host.getNote(id), [host, id]);
  const [about] = useData<Note | null>(host, load, null);
  const loadPage = useCallback(() => host.getProfilePage(id), [host, id]);
  const [page] = useData<string | null>(host, loadPage, null);
  const [failure, setFailure] = useState<string | null>(null);
  // The list may still be the one from before.
  const theirs = notes.filter(({ person }) => person === id);
  const latest = theirs[0];
  const who = about ?? latest;
  if (!who) return null;
  const name = about?.title ?? latest?.name ?? latest?.author ?? '';
  // An article only has their full name, and that is in no address.
  const isPageAuthor = !about && theirs.every(({ kind }) => kind === 'page');
  const profile = isPageAuthor ? null : (page ?? about?.source);
  const facts = [!isPageAuthor && who.author && `@${who.author}`, who.site, countOf(total, 'note')];
  const remove = () => {
    setFailure(null);
    host.removeNote(id).then(
      (isGone) => isGone && onGone(),
      (error: Error) => setFailure(error.message),
    );
  };
  return (
    <section className="gl-person" aria-label={name}>
      <header>
        <Face host={host} person={id} face={about?.picture ?? null} name={name} />
        <h2>{name}</h2>
        <p className="gl-note-about">
          {facts.map((fact) => fact && <span key={fact}>{fact}</span>)}
          {profile && (
            <PageLink host={host} url={profile} className="gl-text-button">
              Open the profile
            </PageLink>
          )}
        </p>
      </header>
      {about && (
        <>
          <OwnWords key={about.id} host={host} note={about} />
          <Tags host={host} note={about} />
        </>
      )}
      {about && total === 0 && (
        <footer>
          <TextButton onClick={remove}>Remove</TextButton>
        </footer>
      )}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}

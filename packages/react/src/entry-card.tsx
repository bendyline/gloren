import {
  type Answered,
  type FieldChange,
  type GlorenHost,
  type KeptEntry,
  type PictureSize,
  addressParts,
  entryWords,
  fieldType,
} from '@bendyline/gloren';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { PageLink } from './page-link.tsx';
import { capital, dayOf, whenOf } from './text.ts';
import { useData } from './use-data.ts';

const hostOf = (url: string) => addressParts(url).host.replace(/^www\./, '');

/** Whether the person wants to see entries as they looked, and a way to change that. */
export function useEntryPictures(host: GlorenHost): readonly [boolean, () => void] {
  const [wanted] = useData(
    host,
    useCallback(() => host.getSettings().then(({ entryPictures }) => entryPictures), [host]),
    false,
  );
  return [wanted, () => void host.changeSettings({ entryPictures: !wanted })];
}

/** The picture of an entry, once the element is in sight. Until then, and without one, null. */
function useEntryPicture(
  host: GlorenHost,
  element: RefObject<HTMLElement | null>,
  id: number,
  version: number | null,
  size: PictureSize | null,
): string | null {
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    setPicture(null);
    if (!element.current || !size) return;
    let current = true;
    const observer = new IntersectionObserver(
      (changes) => {
        if (!changes.some(({ isIntersecting }) => isIntersecting)) return;
        observer.disconnect();
        host.getEntryPicture(id, version, size).then(
          (found) => current && setPicture(found),
          () => {},
        );
      },
      // A little before, also inside what scrolls by itself.
      { rootMargin: '200px', scrollMargin: '200px' },
    );
    observer.observe(element.current);
    return () => {
      current = false;
      observer.disconnect();
    };
  }, [host, element, id, version, size]);
  return picture;
}

/** A post, a job, a link and so on: what it says, or how it looked on its page. It leads there. */
export function EntryCard({
  host,
  entry,
  picture: size,
  version = null,
  changes = [],
  onSearch,
}: {
  host: GlorenHost;
  entry: KeptEntry;
  /** Null for text. */
  picture: PictureSize | null;
  /** Take the picture from this version, if it has the entry. */
  version?: number | null;
  /** What it said before. */
  changes?: readonly FieldChange[];
  /** For a place with entries of all sites. There, a card says more about where it is from. */
  onSearch?: (search: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const picture = useEntryPicture(host, element, entry.id, version, size);
  const { kind, site, fields, goneAt, own, answers } = entry;
  const field = (name: string) => (fields[name] === undefined ? null : String(fields[name]));
  const url = field('url');
  const author = field('author');
  const name = author && (kind === 'post' ? `@${author}` : author);
  const by = own ? `You, ${name}` : name;
  const words = entryWords(entry);
  const from = url && (kind === 'link' || kind === 'result') ? hostOf(url) : null;
  const about = {
    post: [field('name'), field('group')],
    job: [field('place'), field('team'), field('company')],
    link: [from],
    result: [from, field('name')],
    answer: [`AI, asked for “${field('title')}”`],
  }[kind];
  const details = [
    ...about,
    onSearch && from !== site ? site : null,
    typeof fields.at === 'number' ? dayOf(fields.at) : null,
    onSearch && goneAt !== null ? `Gone from its list since ${dayOf(goneAt)}` : null,
  ].filter(Boolean);
  // It has two pixels for each of the page.
  const shown = picture ? <img srcSet={`${picture} 2x`} alt={words} /> : words;
  const className = picture ? 'gl-entry-look' : 'gl-entry-words';
  return (
    <div className="gl-entry-body" ref={element}>
      {answers && <AnswerLine answers={answers} onSearch={onSearch} />}
      {url ? (
        <PageLink host={host} url={url} className={className}>
          {shown}
        </PageLink>
      ) : (
        <p className={className}>{shown}</p>
      )}
      {kind === 'result' && !picture && field('text') && (
        <p className="gl-entry-snippet">{field('text')}</p>
      )}
      {changes.map((change) => (
        <Changed key={change.name} entry={entry} change={change} />
      ))}
      {(onSearch || !picture) && (
        <p className="gl-entry-about">
          {author && onSearch ? (
            <button
              type="button"
              title={own ? 'Show all by you' : 'Show all by them'}
              onClick={() => onSearch(own ? 'by:me' : `by:@${author}`)}
            >
              {by}
            </button>
          ) : (
            by && <span>{by}</span>
          )}
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
        </p>
      )}
    </div>
  );
}

/** Whom it answers, and the beginning of what they said. */
function AnswerLine({
  answers: { author, own, words },
  onSearch,
}: {
  answers: Answered;
  onSearch: ((search: string) => void) | undefined;
}) {
  const whom = own ? 'you' : author ? `@${author}` : 'a post';
  return (
    <p className="gl-entry-answers" title={words ?? undefined}>
      To{' '}
      {author && onSearch ? (
        <button
          type="button"
          title={own ? 'Show all to you' : 'Show all to them'}
          onClick={() => onSearch(own ? 'to:me' : `to:@${author}`)}
        >
          {whom}
        </button>
      ) : (
        whom
      )}
      {words && `: “${words}”`}
    </p>
  );
}

function Changed({
  entry,
  change: { name, was, now },
}: {
  entry: KeptEntry;
  change: FieldChange;
}) {
  const said = (value: string | number) =>
    fieldType(entry.kind, name) === 'time' ? whenOf(Number(value)) : String(value);
  return (
    <p className="gl-entry-change">
      <span>{name === 'at' ? 'Date' : capital(name)}</span> <del>{said(was)}</del>
      {/* What it says now is right above. */}
      {name !== 'text' && name !== 'title' && (
        <>
          {' '}
          <ins>{said(now)}</ins>
        </>
      )}
    </p>
  );
}

import type { GlorenHost, Note, OnlyLink } from '@bendyline/gloren';
import { useId, useState } from 'react';
import { dayOf, whenOf } from './text.ts';
import { changeTags, useWriting } from './use-writing.ts';
import { TextButton } from './versions.tsx';

// The parts of a note that its page, the star and the toolbox share.

/** What the person writes about something, or a note of their own. */
export function OwnWords({
  host,
  note,
  autoFocus = false,
}: {
  host: GlorenHost;
  note: Note;
  autoFocus?: boolean;
}) {
  const { text, write, save, isSaved, failure, other, settle } = useWriting(host, note);
  const isOwn = note.kind === 'note';
  return (
    <div className="gl-own-words">
      <textarea
        className="gl-input"
        aria-label={isOwn ? 'Note' : 'Your words'}
        placeholder={isOwn ? 'Write something' : 'Your words about it'}
        // biome-ignore lint/a11y/noAutofocus: the person opened this to write.
        autoFocus={autoFocus}
        value={text}
        onChange={({ currentTarget }) => write(currentTarget.value)}
        onBlur={save}
      />
      {other !== null ? (
        <div className="gl-warning" role="alert">
          <p>
            This text was changed elsewhere, too, as in another program or on another computer. Now
            it says there:
          </p>
          <blockquote>{other || 'Nothing.'}</blockquote>
          <div className="gl-version-tools">
            <TextButton onClick={() => settle([text.trim(), other].filter(Boolean).join('\n\n'))}>
              Keep both
            </TextButton>
            <TextButton onClick={() => settle(text)}>Keep mine</TextButton>
            <TextButton onClick={() => settle(other)}>Take the other one</TextButton>
          </div>
        </div>
      ) : failure ? (
        <p className="gl-failure" role="alert">
          Not saved. {failure} <TextButton onClick={save}>Try again</TextButton>
        </p>
      ) : (
        !isSaved && <output className="gl-quiet gl-own-state">Saving…</output>
      )}
    </div>
  );
}

export function Tags({ host, note }: { host: GlorenHost; note: Note }) {
  const [typed, setTyped] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const change = (next: (tags: readonly string[]) => readonly string[]) => {
    setFailure(null);
    changeTags(host, note, next).catch((error: Error) => setFailure(error.message));
  };
  const add = () => {
    const added = typed
      .split(',')
      .map((tag) =>
        tag
          .replace(/^[#\s]+/, '')
          .trim()
          .slice(0, 100),
      )
      .filter(Boolean);
    setTyped('');
    if (added.length > 0) change((tags) => [...tags, ...added]);
  };
  return (
    <div className="gl-tags">
      {note.tags.map((tag) => (
        <span key={tag} className="gl-tag">
          {tag}
          <button
            type="button"
            aria-label={`Remove the tag ${tag}`}
            onClick={() => change((tags) => tags.filter((one) => one !== tag))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        className="gl-tag-field"
        aria-label="Add a tag"
        placeholder={note.tags.length > 0 ? 'Add' : 'Add a tag'}
        value={typed}
        onChange={({ currentTarget }) => setTyped(currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          } else if (event.key === 'Backspace' && !typed && note.tags.length > 0) {
            change((tags) => tags.slice(0, -1));
          }
        }}
        onBlur={add}
      />
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
    </div>
  );
}

const WHY: Readonly<Record<OnlyLink, string>> = {
  'site-asks':
    'Only the link is kept, because this site asks browsers not to store its pages, as banks and mail do.',
  secret: 'Only the link is kept, because this page asks for a password or a card.',
  nothing: 'Only the link is kept. Gloren found nothing to read here.',
};

/** What is in the notebook about the page in front, to write in. */
export function PageNoteCard({
  host,
  note,
  saving,
  onlyLink,
  autoFocus = false,
}: {
  host: GlorenHost;
  note: Note;
  saving: boolean;
  onlyLink: OnlyLink | null;
  autoFocus?: boolean;
}) {
  const says = [
    note.rememberedAt && `Remembered ${whenInText(note.rememberedAt)}`,
    note.likedAt && `Liked ${whenInText(note.likedAt)}`,
    note.unlikedAt && `Like taken back ${whenInText(note.unlikedAt)}`,
  ].filter(Boolean);
  return (
    <>
      <OwnWords key={note.id} host={host} note={note} autoFocus={autoFocus} />
      <Tags host={host} note={note} />
      {saving ? (
        <p className="gl-quiet gl-note-state">Saving its text and pictures…</p>
      ) : note.savedText === null ? (
        <div className="gl-version-note">
          <p className="gl-quiet">{onlyLink ? WHY[onlyLink] : 'Only the link is kept.'}</p>
          <TextButton onClick={() => host.savePageText().catch(() => {})}>
            Save its text, too
          </TextButton>
        </div>
      ) : (
        <p className="gl-quiet gl-note-state">{says.join('. ')}.</p>
      )}
    </>
  );
}

/** For the middle of a sentence. */
export const whenInText = (at: number): string =>
  whenOf(at).replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase());

/** What a note is and where it is from, in a few words. */
export function aboutNote(note: Pick<Note, 'kind' | 'author' | 'name' | 'site' | 'publishedAt'>) {
  const by = note.author && note.kind === 'post' ? `@${note.author}` : (note.name ?? note.author);
  return [by, note.site, note.publishedAt && dayOf(note.publishedAt)].filter(
    (part): part is string => !!part,
  );
}

/** Says what is wrong with the folder, and leads to what helps. */
export function NotebookTrouble({
  host,
  problem,
  folder,
}: {
  host: GlorenHost;
  problem: 'missing' | 'unreadable';
  folder: string;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const textId = useId();
  return (
    <section className="gl-warning" aria-labelledby={textId}>
      <p id={textId}>
        {problem === 'missing'
          ? `The folder of your notebook is not there: ${folder}. What you like and remember waits until it is.`
          : `Some files of your notebook cannot be read now. Another program may use them, or they are only in the cloud: ${folder}`}
      </p>
      {problem === 'missing' && (
        <button
          type="button"
          className="gl-button"
          onClick={() => {
            setFailure(null);
            host.moveNotebook().catch((error: Error) => setFailure(error.message));
          }}
        >
          Find it…
        </button>
      )}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}

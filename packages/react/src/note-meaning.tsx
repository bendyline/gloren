import type { GlorenHost, NotebookMeaning } from '@bendyline/gloren';
import { useState } from 'react';
import { useNotebook } from './page-note.tsx';
import { TextButton } from './versions.tsx';

// Finding notes that say the same in other words. A model has to read all notes for it, so it is off
// until the person turns it on, and the app asks them once more.

const TROUBLE: Readonly<Record<NonNullable<NotebookMeaning['problem']>, string>> = {
  'no-ai':
    'Searching by meaning needs AI, which is off or not ready. Until then, only the words count.',
  'other-model':
    'Your Gezel has another model for this than Gloren knows. A newer Gloren may know it. Until then, only the words count.',
  failed:
    'The model could not read your notes. It may not be downloaded yet, and that needs the internet. Gloren tries it again later.',
};

function progressOf({ percent }: NotebookMeaning): string {
  if (percent === 100) return 'The model has read all your notes.';
  if (percent > 0) return `The model has read ${percent}% of your notes.`;
  return 'Gezel gets the model ready. The first time, that can take some minutes.';
}

/** What the settings say about it. */
export function MeaningSettings({ host, onAi }: { host: GlorenHost; onAi: () => void }) {
  const { meaning, notes } = useNotebook(host);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <section>
      <h2>Search by meaning</h2>
      <label className="gl-check">
        <input
          type="checkbox"
          checked={meaning.isOn}
          onChange={({ currentTarget }) => {
            setFailure(null);
            host
              .useMeaning(currentTarget.checked)
              .catch((error: Error) => setFailure(error.message));
          }}
        />
        Also find notes that say the same in other words
      </label>
      <p className="gl-quiet">
        A small model reads all your notes for this. It runs on this computer, and nothing you wrote
        leaves it. Gezel downloads it once, about 130 MB. It understands English, and other notes
        are still found by their words. Where AI may look through your notebook, it finds more this
        way, too, and what fits a post or a draft.
      </p>
      {meaning.problem ? (
        <p className="gl-warning">
          {TROUBLE[meaning.problem]}{' '}
          {meaning.problem === 'no-ai' && (
            <TextButton onClick={onAi}>Open the settings of AI</TextButton>
          )}
        </p>
      ) : (
        meaning.isOn && notes > 0 && <p className="gl-quiet">{progressOf(meaning)}</p>
      )}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}

/** Under a search that found little, the way to find more, or why there is not more yet. */
export function MeaningOffer({ host }: { host: GlorenHost }) {
  const { meaning, notes } = useNotebook(host);
  if (notes === 0 || (meaning.percent === 100 && !meaning.problem)) return null;
  if (meaning.isOn) {
    const { problem } = meaning;
    return <p className="gl-quiet">{problem ? TROUBLE[problem] : progressOf(meaning)}</p>;
  }
  return (
    <p className="gl-quiet">
      Only the words count here.{' '}
      <TextButton onClick={() => host.useMeaning(true).catch(() => {})}>
        Also find what says the same in other words…
      </TextButton>
    </p>
  );
}

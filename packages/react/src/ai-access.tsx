import type { AiModelInfo } from '@bendyline/gezel-app-kit';
import type { AiAccess, AiAccessKind, GlorenHost } from '@bendyline/gloren';
import { useCallback } from 'react';
import { useData } from './use-data.ts';

/** What AI may look up. Null until it is known. */
export const useAiAccess = (host: GlorenHost): AiAccess | null =>
  useData<AiAccess | null>(
    host,
    useCallback(() => host.getAiAccess(), [host]),
    null,
  )[0];

/** The two yeses, to give and to take back. The app asks once more before it takes one for given. */
export function AiAccessChecks({ host }: { host: GlorenHost }) {
  const access = useAiAccess(host);
  if (!access) return null;
  const check = (what: AiAccessKind, label: string) => (
    <label className="gl-check">
      <input
        type="checkbox"
        checked={access[what]}
        disabled={what === 'cloud' && !access.browsed}
        onChange={({ currentTarget }) =>
          void host.allowAi(what, currentTarget.checked).catch(() => {})
        }
      />
      {label}
    </label>
  );
  return (
    <div className="gl-ai-access">
      {check('browsed', 'AI may look through your notebook and what you browsed')}
      <p className="gl-quiet">
        When you ask it something, it can search your notebook, with what you wrote in it and the
        folders you added to it, and what Gloren keeps from pages you visited: their text, the
        posts, jobs and links on them, who you are there, and what changed. When it recommends what
        to do with posts, Gloren looks there for what fits them, without a question from you.
      </p>
      {check('cloud', 'Cloud models may, too')}
      <p className="gl-quiet">
        They do not run on this computer. What they look up, and what Gloren looks up for them, is
        sent to the company that runs them.
      </p>
    </div>
  );
}

/** Under an answer for which AI wanted to look something up and may not. */
export function AskForAccess({
  missing,
  model,
  onAllow,
}: {
  missing: AiAccessKind;
  model: Pick<AiModelInfo, 'label'>;
  onAllow: () => void;
}) {
  return (
    <div className="gl-waiting">
      <p className="gl-quiet">
        {missing === 'browsed'
          ? 'AI may not look through your notebook and what you browsed: the text of pages you visited, the posts, jobs and links on them, who you are there, and what changed.'
          : `${model.label} does not run on this computer. It needs a yes of its own to look through your notebook and what you browsed.`}
      </p>
      <button type="button" className="gl-button" onClick={onAllow}>
        Allow it and ask again…
      </button>
    </div>
  );
}

import type { AiHost } from '@bendyline/gezel-app-kit';
import {
  AiProvider,
  AiSettings,
  KnowledgeCatalogs,
  useLiveAiStatus,
} from '@bendyline/gezel-app-kit/react';
import type { GlorenHost } from '@bendyline/gloren';
import { useMemo, useRef } from 'react';
import { AdviceSettings } from './advice.tsx';
import { AiAccessChecks } from './ai-access.tsx';
import { Dialog } from './dialog.tsx';

/** The same AI, telling when a download has started. The kit's dialog does not say. */
export function tellingAdded(ai: AiHost, onAdded: () => void): AiHost {
  const { library } = ai;
  if (!library) return ai;
  const add = async (id: string) => {
    const result = await library.add(id);
    if (result.ok) onAdded();
    return result;
  };
  return { ...ai, library: { ...library, add } };
}

/** Whether AI is on, which model answers, and how to get another. */
export function AiModels({ ai: host }: { ai: AiHost }) {
  /** Closes the list of models to add, while it is open. */
  const closeModels = useRef<(() => void) | null>(null);
  const ai = useMemo(() => tellingAdded(host, () => closeModels.current?.()), [host]);
  return (
    <div className="gl-ai-models">
      <AiProvider host={ai} labels={{ appName: 'Gloren' }}>
        <AiSettings
          bare
          models="simple"
          renderDialog={(props) => {
            closeModels.current = props.onClose;
            return <Dialog {...props} />;
          }}
        />
      </AiProvider>
      <p className="gl-quiet">
        AI reads a page only when you ask it something, and the posts on it when you want
        recommendations. With a model on this computer, nothing leaves it.
      </p>
    </div>
  );
}

const CATALOG_LABELS = {
  intro:
    'Reference works that AI looks things up in when you ask it something. Each is downloaded once, and searched on this computer.',
  confirmRemovalText: (name: string) =>
    `Remove ${name}? If you connected your own Gezel, its other apps lose it as well.`,
};

/** Reference works to download. Gezel knows of them only while AI is on. */
function AiKnowledge({ ai }: { ai: AiHost }) {
  const { status } = useLiveAiStatus(ai);
  return (
    <section className="gl-ai-knowledge">
      <h2>Knowledge</h2>
      {status?.kind === 'ready' && ai.knowledge ? (
        // Another Gezel has other catalogs, and they are read only once.
        <KnowledgeCatalogs
          key={status.provider.mode}
          knowledge={ai.knowledge}
          labels={CATALOG_LABELS}
          renderDialog={(props) => <Dialog {...props} />}
        />
      ) : (
        <p className="gl-quiet">
          Once AI is on, you can download reference works here for it to look things up in.
        </p>
      )}
    </section>
  );
}

/** All there is to decide about AI, in one place. */
export function AiTab({ host, ai }: { host: GlorenHost; ai: AiHost }) {
  return (
    <>
      <section>
        <h2>Model</h2>
        <AiModels ai={ai} />
      </section>
      <AiKnowledge ai={ai} />
      <section>
        <h2>What AI may look through</h2>
        <AiAccessChecks host={host} />
      </section>
      <AdviceSettings host={host} />
    </>
  );
}

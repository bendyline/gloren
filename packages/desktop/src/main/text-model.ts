import type { AiStatus } from '@bendyline/gezel-app-kit';
import type { KitHost } from '@bendyline/gezel-app-kit/host';
import type { GezelConnection } from './gezel-connection.ts';
import { MEANING, type Meaning } from './meaning.ts';

/** `busy`: the person waits for an answer of a model. */
export type TextModelState = 'off' | 'starting' | 'ready' | 'busy';

/** Finds out what texts mean. It is there while AI is on. */
export interface TextModel {
  readonly state: TextModelState;
  /** Called when the state is another one. */
  onChange(listener: () => void): void;
  /** What each text means. The first time, this may take minutes, for the model is downloaded. */
  embed(texts: readonly string[], signal: AbortSignal): Promise<readonly Meaning[]>;
}

/** Gezel answers with another model than the one that Gloren knows. */
export class OtherModel extends Error {}

function stateOf(status: AiStatus): TextModelState {
  if (status.kind === 'ready') return status.activeRequests > 0 ? 'busy' : 'ready';
  return status.kind === 'connecting' ? 'starting' : 'off';
}

/**
 * Gezel's own model for texts, over the connection that the assistant has. Whatever model the person
 * chose for answers, also one in a cloud, this one runs on their computer.
 */
export function gezelTextModel(
  host: Pick<KitHost<GezelConnection>, 'onStatus' | 'getPreferences' | 'currentConnection'>,
): TextModel {
  let state: TextModelState = 'starting';
  const listeners: (() => void)[] = [];
  const become = (next: TextModelState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };
  let isTold = false;
  host.onStatus((status) => {
    isTold = true;
    become(stateOf(status));
  });
  // Where AI is off, nobody tells a status when the app starts.
  host.getPreferences().then(
    ({ enabled }) => !enabled && !isTold && become('off'),
    () => {},
  );
  return {
    get state() {
      return state;
    },
    onChange: (listener) => void listeners.push(listener),
    async embed(texts, signal) {
      const connection = host.currentConnection();
      if (!connection) throw new Error('AI is not there now.');
      const { model, data } = await connection.app.embeddings(
        { model: 'gezel:embeddings', input: [...texts] },
        { signal },
      );
      if (model !== MEANING.model.repo) throw new OtherModel(`Gezel reads texts with ${model}.`);
      const meanings = data.toSorted((a, b) => a.index - b.index).map(({ embedding }) => embedding);
      const isWhole = meanings.every(
        (meaning) => meaning.length === MEANING.dimensions && meaning.every(Number.isFinite),
      );
      if (meanings.length !== texts.length || !isWhole) {
        throw new Error('Gezel sent something else than what the texts mean.');
      }
      return meanings;
    },
  };
}

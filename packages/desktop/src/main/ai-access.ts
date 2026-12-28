import type { AiModelInfo } from '@bendyline/gezel-app-kit';
import type { KitHost } from '@bendyline/gezel-app-kit/host';
import {
  type AiAccess,
  type AiAccessKind,
  NO_AI_ACCESS,
  isBrowsedTool,
  missingAccess,
} from '@bendyline/gloren';
import type { ProfileStore } from './store.ts';

const FACT = 'ai-access';
/**
 * A yes counts only for what its question said. The first one did not speak of the text of pages,
 * the second one not of the names that the person has on sites, the third not of the notebook, the
 * fourth not of what AI recommends, for which it looks without a question from the person, and the
 * fifth not of folders that they add to the notebook.
 */
const QUESTION = 6;

/**
 * Keeps what the person browsed from an AI that may not see it. It asks the host of the models
 * itself which one answers, and does not believe the interface.
 */
export class AiGate {
  readonly #store: Pick<ProfileStore, 'getFact' | 'setFact'>;
  /** The one that would answer a question now. */
  #model: AiModelInfo | null = null;
  /** Answers that models elsewhere still work on. Another one may have been chosen meanwhile. */
  #elsewhere = 0;
  /** Chats in which something was looked up. */
  readonly #knowing = new Set<string>();

  constructor(
    store: Pick<ProfileStore, 'getFact' | 'setFact'>,
    host: Pick<KitHost, 'onStatus' | 'runTurn'>,
  ) {
    this.#store = store;
    host.onStatus((status) => {
      this.#model = status.kind === 'ready' ? status.model : null;
    });
    this.#guard(host);
  }

  get access(): AiAccess {
    const saved = this.#store.getFact(FACT) as
      | (Partial<AiAccess> & { readonly question?: number })
      | null;
    if (saved?.browsed !== true || saved.question !== QUESTION) return NO_AI_ACCESS;
    return { browsed: true, cloud: saved.cloud === true };
  }

  /** The second means nothing without the first, and goes with it. */
  allow(what: AiAccessKind, allowed: boolean): void {
    const access = { ...this.access, [what]: allowed };
    this.#store.setFact(FACT, { ...(access.browsed ? access : NO_AI_ACCESS), question: QUESTION });
  }

  /** The model that would answer now. */
  get model(): AiModelInfo | null {
    return this.#model;
  }

  /** Whether this model may get what the person has in the notebook, or browsed. */
  mayKnow(model: Pick<AiModelInfo, 'local'>): boolean {
    return missingAccess(this.access, model.local) === null;
  }

  /** What the person has not allowed yet for the model that asks, or null when it may look. */
  missing(): AiAccessKind | null {
    return missingAccess(this.access, this.#model?.local === true && this.#elsewhere === 0);
  }

  /** What was looked up is a part of its chat, and must not go to another model with it. */
  #guard(host: Pick<KitHost, 'runTurn'>): void {
    const run = host.runTurn.bind(host);
    host.runTurn = (request, handlers) => {
      const isCurrent = request.model === undefined || request.model === this.#model?.id;
      const isLocal = isCurrent && this.#model?.local === true;
      const { conversationId = '' } = request;
      if (this.#knowing.has(conversationId) && missingAccess(this.access, isLocal)) {
        const error = {
          code: 'invalid-request',
          message: 'This model may not see your notebook or what you browsed. Begin a new chat.',
        } as const;
        handlers.onEvent({ kind: 'error', error });
        return { done: Promise.resolve({ ok: false, error }), cancel: () => {} };
      }
      const turn = run(request, {
        ...handlers,
        onToolCall: async (call) => {
          const result = await handlers.onToolCall(call);
          if (isBrowsedTool(call.name) && !result.isError) this.#knowing.add(conversationId);
          return result;
        },
      });
      if (!isLocal) {
        this.#elsewhere += 1;
        const end = () => {
          this.#elsewhere -= 1;
        };
        turn.done.then(end, end);
      }
      return turn;
    };
  }
}

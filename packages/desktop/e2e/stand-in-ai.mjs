import { parseAiChatRequest } from '@bendyline/gezel-app-kit';
import {
  createFakeAiHost,
  createFakeModelLibrary,
  fakeLibraryModel,
} from '@bendyline/gezel-app-kit/testing';

/** A catalog that nobody downloaded yet. */
const LAMPS = {
  id: 'lamps',
  name: 'Lamps of the world',
  description: 'Every lamp there is',
  version: '1.0.0',
  installedVersion: null,
  enabled: false,
  updateAvailable: false,
  downloadBytes: 3_000_000,
  documents: 12,
  state: 'available',
  percent: null,
  message: null,
};

/** What the model for texts knows of. What is about none of these is like nothing else. */
const SUBJECTS = [/insomnia|awake|sleep/i, /lamp|lantern/i, /tax|salary/i];
function meaningOf(text) {
  const meaning = Array(384).fill(0);
  const subject = SUBJECTS.findIndex((one) => one.test(text));
  meaning[subject < 0 ? 9 : subject + 1] = 1;
  return meaning;
}
/** The part of a connection to Gezel that Gloren uses itself. The kit has the rest. */
const app = {
  async embeddings({ input }) {
    globalThis.aiTexts.push(...input);
    const data = input.map((text, index) => ({ index, embedding: meaningOf(text) }));
    return { model: 'Xenova/bge-small-en-v1.5', data };
  },
};

/**
 * A model for tests, in the main process. A test says what it answers with `aiAnswers`, by the name of
 * the format that was asked for, and finds in `aiRequests` what it was asked, and in `aiTurns` the
 * questions from the chat. With `thinks`, it does not answer at all. `aiTexts` has the texts whose
 * meaning it was asked for.
 */
export default function standInAi() {
  const models = [
    ['dusk', 'Dusk', true],
    ['cloud', 'Far Cloud', false],
  ].map(([id, label, local], index) => ({
    id,
    label,
    local,
    contextWindow: 32_768,
    isDefault: index === 0,
  }));
  globalThis.aiRequests = [];
  globalThis.aiTurns = [];
  globalThis.aiTexts = [];
  globalThis.aiAnswers = {};
  const host = createFakeAiHost({
    preferences: { enabled: true, model: process.env.GLOREN_TEST_MODEL ?? 'dusk' },
    models,
    library: createFakeModelLibrary(
      models.map(({ id, label }) => fakeLibraryModel({ id, label, state: 'ready' })),
    ),
    knowledge: { catalogs: [LAMPS], articles: [] },
    async turn(request, run) {
      globalThis.aiTurns.push(request);
      run.delta('So it is.');
      return 'So it is.';
    },
    reply(request) {
      globalThis.aiRequests.push(request);
      const answer = globalThis.aiAnswers[request.responseFormat?.name];
      return typeof answer === 'string' ? answer : JSON.stringify(answer ?? {});
    },
  });
  const { chat } = host;
  return Object.assign(host, {
    // The real one refuses what it does not know.
    chat(request, onEvent) {
      if (!parseAiChatRequest(request)) throw new Error('Not a request that a model would get');
      if (!globalThis.aiAnswers.thinks) return chat(request, onEvent);
      // It goes on until somebody stops it.
      const { promise: done, resolve } = Promise.withResolvers();
      const stopped = { ok: true, value: { text: '', finishReason: 'cancelled' } };
      return { done, cancel: () => resolve(stopped) };
    },
    // As the real one does, it says who answers once the app has started.
    start: async () => host.setStatus(await host.status()),
    dispose: async () => {},
    release() {},
    knowledgeFor: () => host.knowledge,
    currentConnection: () => ({ app }),
  });
}

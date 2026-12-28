import type { AiStatus } from '@bendyline/gezel-app-kit';
import { expect, it, vi } from 'vitest';
import type { GezelConnection } from './gezel-connection.ts';
import { MEANING, NO_MEANING } from './meaning.ts';
import { OtherModel, gezelTextModel } from './text-model.ts';

const { signal } = new AbortController();
const READY = {
  kind: 'ready',
  provider: {},
  model: null,
  activeRequests: 0,
} as unknown as AiStatus;

function gezel(answer: { model?: string; data?: readonly object[] } = {}, enabled = true) {
  let tell: (status: AiStatus) => void = () => {};
  const embeddings = vi.fn(async (_request: object) => ({
    ...{ model: MEANING.model.repo, data: [{ index: 0, embedding: [...NO_MEANING] }] },
    ...answer,
  }));
  const connection = { app: { embeddings } } as unknown as GezelConnection;
  let current: GezelConnection | null = null;
  const model = gezelTextModel({
    onStatus(listener) {
      tell = listener;
      return () => {};
    },
    getPreferences: async () => ({ enabled, model: null }),
    currentConnection: () => current,
  });
  return {
    model,
    embeddings,
    say(status: AiStatus) {
      current = status.kind === 'ready' ? connection : null;
      tell(status);
    },
  };
}

it('says whether it is there, once for each state', () => {
  const { model, say } = gezel();
  const states: string[] = [model.state];
  model.onChange(() => states.push(model.state));
  say(READY);
  say(READY);
  say({ ...READY, activeRequests: 1 } as AiStatus);
  say({ ...READY, activeRequests: 2 } as AiStatus);
  say({ kind: 'unavailable', reason: 'disconnected' } as AiStatus);
  expect(states).toEqual(['starting', 'ready', 'busy', 'off']);
});

it('knows that AI is off before anybody turned it on', async () => {
  const { model, say } = gezel({}, false);
  await vi.waitFor(() => expect(model.state).toBe('off'));
  say(READY);
  expect(model.state).toBe('ready');
});

it('asks the model for texts that Gezel has on this computer', async () => {
  const { model, embeddings, say } = gezel();
  await expect(model.embed(['Lamps'], signal)).rejects.toThrow('AI is not there');
  say(READY);
  expect(await model.embed(['Lamps'], signal)).toEqual([NO_MEANING]);
  expect(embeddings.mock.calls[0]?.[0]).toEqual({ model: 'gezel:embeddings', input: ['Lamps'] });
});

it('puts the answers in order, and takes only what it can compare', async () => {
  const other = NO_MEANING.with(1, 1);
  const ask = (answer: Parameters<typeof gezel>[0]) => {
    const { model, say } = gezel(answer);
    say(READY);
    return model.embed(['a', 'b'], signal);
  };
  const data = [
    { index: 1, embedding: other },
    { index: 0, embedding: NO_MEANING },
  ];
  expect(await ask({ data })).toEqual([NO_MEANING, other]);
  await expect(ask({ data, model: 'another/model' })).rejects.toThrow(OtherModel);
  await expect(ask({ data: data.slice(1) })).rejects.toThrow('something else');
  await expect(ask({ data: [data[0] ?? {}, { index: 0, embedding: [1, 2] }] })).rejects.toThrow(
    'something else',
  );
});

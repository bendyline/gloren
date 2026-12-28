import type { AiHost, AiModelInfo, AiStatus } from '@bendyline/gezel-app-kit';
import type { KitHost } from '@bendyline/gezel-app-kit/host';
import { type Mock, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiGate } from './ai-access.ts';

type Request = Parameters<KitHost['runTurn']>[0];
type Handlers = Parameters<KitHost['runTurn']>[1];

const model = (id: string, local: boolean): AiModelInfo => ({
  id,
  label: id,
  local,
  contextWindow: null,
  isDefault: false,
});
const HERE = model('here', true);
const THERE = model('there', false);

describe('what AI may look up', () => {
  let facts: Map<string, unknown>;
  let tell: (status: AiStatus) => void;
  let end: () => void;
  let host: Pick<KitHost, 'onStatus' | 'runTurn'>;
  let started: Mock<(request: Request) => void>;
  let use: (tool: string) => Promise<unknown>;
  let gate: AiGate;

  const store = {
    getFact: (key: string) => facts.get(key) ?? null,
    setFact: (key: string, value: unknown) => void facts.set(key, value),
  };
  const answers = (one: AiModelInfo | null) =>
    tell({
      kind: 'ready',
      provider: { name: 'Gezel', version: null, mode: 'hosted' },
      model: one,
      activeRequests: 0,
    });
  const ask = (more: Partial<Request> = {}, isError = false) => {
    const onEvent = vi.fn();
    const request: Request = {
      instructions: '',
      history: [],
      input: 'And now?',
      tools: [],
      ...more,
    };
    const handlers: Handlers = { onEvent, onToolCall: async () => ({ text: '', isError }) };
    return { onEvent, turn: host.runTurn(request, handlers) };
  };

  beforeEach(() => {
    facts = new Map();
    started = vi.fn();
    host = {
      onStatus(listener: Parameters<AiHost['onStatus']>[0]) {
        tell = listener;
        return () => {};
      },
      runTurn(request, { onToolCall }) {
        started(request);
        use = (name) => onToolCall({ name } as Parameters<typeof onToolCall>[0]);
        const done = new Promise<never>((_, fail) => {
          end = () => fail(new Error('over'));
        });
        return { done, cancel: () => {} };
      },
    };
    gate = new AiGate(store, host);
  });

  it('is nothing until the person says yes, and a yes of its own for a model elsewhere', () => {
    answers(HERE);
    expect(gate.missing()).toBe('browsed');
    gate.allow('browsed', true);
    expect(gate.missing()).toBeNull();
    answers(THERE);
    expect(gate.missing()).toBe('cloud');
    gate.allow('cloud', true);
    expect(gate.missing()).toBeNull();
    // It holds the next time as well.
    expect(new AiGate(store, host).access).toEqual({ browsed: true, cloud: true });
  });

  it('is nothing again once it is taken back, also for a model elsewhere', () => {
    gate.allow('browsed', true);
    gate.allow('cloud', true);
    gate.allow('cloud', false);
    expect(gate.access).toEqual({ browsed: true, cloud: false });
    gate.allow('cloud', true);
    gate.allow('browsed', false);
    gate.allow('browsed', true);
    expect(gate.access).toEqual({ browsed: true, cloud: false });
    // The second means nothing alone.
    gate.allow('browsed', false);
    gate.allow('cloud', true);
    expect(gate.access).toEqual({ browsed: false, cloud: false });
  });

  it('counts no yes to a question that spoke of less', () => {
    // The latest before this one did not speak of folders that the person adds to the notebook.
    for (const question of [undefined, 3, 4, 5]) {
      facts.set('ai-access', { browsed: true, cloud: true, question });
      answers(HERE);
      expect(gate.access).toEqual({ browsed: false, cloud: false });
      expect(gate.missing()).toBe('browsed');
    }
    // Nor does the old one for models elsewhere come back with the new one.
    gate.allow('browsed', true);
    expect(gate.access).toEqual({ browsed: true, cloud: false });
  });

  it('counts a model as one elsewhere while nothing is known about it', () => {
    gate.allow('browsed', true);
    expect(gate.missing()).toBe('cloud');
    answers(HERE);
    answers(null);
    expect(gate.missing()).toBe('cloud');
    answers(HERE);
    tell({ kind: 'unavailable', reason: 'opt-out' });
    expect(gate.missing()).toBe('cloud');
  });

  it('says for a single model whether it may know', () => {
    expect(gate.model).toBeNull();
    answers(HERE);
    expect(gate.model).toEqual(HERE);
    expect(gate.mayKnow(HERE)).toBe(false);
    gate.allow('browsed', true);
    expect([gate.mayKnow(HERE), gate.mayKnow(THERE)]).toEqual([true, false]);
    gate.allow('cloud', true);
    expect(gate.mayKnow(THERE)).toBe(true);
  });

  it('goes by the model that works on the answer, and not by the one chosen meanwhile', async () => {
    gate.allow('browsed', true);
    answers(THERE);
    const { turn } = ask();
    answers(HERE);
    expect(gate.missing()).toBe('cloud');
    end();
    await turn.done.catch(() => {});
    expect(gate.missing()).toBeNull();

    // One that is named in the question counts, too.
    ask({ model: 'there' });
    expect(gate.missing()).toBe('cloud');
  });

  it('goes to no other model with the chat that it became a part of', async () => {
    const chat = { conversationId: 'chat-1' };
    gate.allow('browsed', true);
    answers(HERE);
    ask(chat);
    await use('find_entries');
    expect(started).toHaveBeenCalledTimes(1);

    answers(THERE);
    const { onEvent, turn } = ask(chat);
    expect(started).toHaveBeenCalledTimes(1);
    expect(await turn.done).toMatchObject({ ok: false, error: { code: 'invalid-request' } });
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'error' }));
    // It answers in other chats, as before.
    ask({ conversationId: 'chat-2' });
    expect(started).toHaveBeenCalledTimes(2);
    gate.allow('cloud', true);
    ask(chat);
    expect(started).toHaveBeenCalledTimes(3);

    // Taken back is taken back, also here.
    gate.allow('browsed', false);
    answers(HERE);
    ask(chat);
    expect(started).toHaveBeenCalledTimes(3);
  });

  it('leaves a chat alone in which nothing was found out', async () => {
    const chat = { conversationId: 'chat-1' };
    answers(THERE);
    ask(chat, true);
    await use('find_entries');
    ask(chat);
    await use('read_page');
    ask(chat);
    expect(started).toHaveBeenCalledTimes(3);
  });
});

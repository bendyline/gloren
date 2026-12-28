import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NO_MEANING } from './meaning.ts';
import { NotebookReader } from './notebook-reader.ts';
import { OtherModel, type TextModel, type TextModelState } from './text-model.ts';

const MINUTE = 60_000;

let facts: Map<string, unknown>;
let state: TextModelState;
let listener: () => void;
let unread: string[];
let embed: ReturnType<typeof vi.fn<TextModel['embed']>>;
const learnt: string[] = [];
const changed = vi.fn();
const late = vi.fn();
let reader: NotebookReader;
let total: number;

const begin = () => {
  reader = new NotebookReader({
    store: {
      getFact: (key: string) => facts.get(key) ?? null,
      setFact: (key: string, value: unknown) => void facts.set(key, value),
    } as ConstructorParameters<typeof NotebookReader>[0]['store'],
    model: {
      get state() {
        return state;
      },
      onChange(one) {
        listener = one;
      },
      embed,
    },
    notes: {
      get meanings() {
        return { total, read: total - unread.length };
      },
      unread: async (most) => unread.slice(0, most).map((input) => ({ hash: input, input })),
      async learn(parts) {
        for (const { hash } of parts) learnt.push(hash);
        unread = unread.filter((one) => !learnt.includes(one));
      },
    },
    changed,
    late,
  });
};
const become = (now: TextModelState) => {
  state = now;
  listener();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  facts = new Map();
  state = 'ready';
  unread = Array.from({ length: 20 }, (_, index) => `part ${index}`);
  total = 20;
  learnt.length = 0;
  changed.mockClear();
  late.mockClear();
  embed = vi.fn<TextModel['embed']>(async (texts) => texts.map(() => NO_MEANING));
  begin();
});
afterEach(() => {
  reader.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('reads nothing, and asks nothing, until the person wants it', async () => {
  reader.wake();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(await reader.of(['lamps'], 100)).toEqual([null]);
  expect(embed).not.toHaveBeenCalled();
  expect(reader.state).toEqual({ isOn: false, percent: 0, problem: null });
});

it('reads a few parts at a time until it has them all, and goes on after a restart', async () => {
  reader.turn(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(learnt).toHaveLength(8);
  expect(reader.state).toEqual({ isOn: true, percent: 40, problem: null });
  reader.close();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(learnt).toHaveLength(8);

  begin();
  reader.wake();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(learnt).toHaveLength(20);
  expect(reader.state.percent).toBe(100);
  expect(embed.mock.calls.map(([texts]) => texts.length)).toEqual([8, 8, 4]);

  // A new note.
  total = 21;
  unread = ['new'];
  reader.wake();
  await vi.advanceTimersByTimeAsync(0);
  expect(learnt.at(-1)).toBe('new');
  reader.turn(false);
  expect(reader.state.isOn).toBe(false);
});

it('waits until AI is there, and while a model answers the person', async () => {
  state = 'starting';
  reader.turn(true);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(reader.state.problem).toBeNull();
  become('off');
  expect(reader.state.problem).toBe('no-ai');
  become('busy');
  reader.wake();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(embed).not.toHaveBeenCalled();
  become('ready');
  await vi.advanceTimersByTimeAsync(0);
  expect(learnt).toHaveLength(8);
});

it('tries again after a failure, each time later, whatever else happens', async () => {
  embed.mockRejectedValue(new Error('no internet'));
  reader.turn(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(reader.state.problem).toBe('failed');
  // Somebody writes in a note meanwhile.
  reader.wake();
  await vi.advanceTimersByTimeAsync(MINUTE - 1);
  expect(embed).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(embed).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(2 * MINUTE - 1);
  expect(embed).toHaveBeenCalledTimes(2);
  embed.mockRejectedValue(new OtherModel('another'));
  await vi.advanceTimersByTimeAsync(1);
  expect(reader.state.problem).toBe('other-model');
  embed.mockImplementation(async (texts) => texts.map(() => NO_MEANING));
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(reader.state).toEqual({ isOn: true, percent: 100, problem: null });
});

it('knows what a question means, and asks for it once', async () => {
  reader.turn(true);
  await vi.advanceTimersByTimeAsync(MINUTE);
  embed.mockClear();
  const german = 'Wie reinigt man die Linse einer Lampe, und was ist dabei wichtig?';
  expect(await reader.of(['lamps', german, 'lamps', ''], 100)).toEqual([
    ...[NO_MEANING, null, NO_MEANING, null],
  ]);
  expect(await reader.of(['lamps'], 100)).toEqual([NO_MEANING]);
  expect(embed).toHaveBeenCalledTimes(1);
  expect(embed.mock.calls[0]?.[0]).toEqual([
    'Represent this sentence for searching relevant passages: lamps',
  ]);
});

it('does not wait for an answer that takes long, and says when it came', async () => {
  reader.turn(true);
  await vi.advanceTimersByTimeAsync(MINUTE);
  const { promise, resolve } = Promise.withResolvers<(typeof NO_MEANING)[]>();
  embed.mockReturnValue(promise);
  const asked = reader.of(['lamps'], 1_500);
  await vi.advanceTimersByTimeAsync(1_500);
  expect(await asked).toEqual([null]);
  expect(late).not.toHaveBeenCalled();
  resolve([NO_MEANING]);
  await vi.advanceTimersByTimeAsync(0);
  expect(late).toHaveBeenCalledTimes(1);
  expect(await reader.of(['lamps'], 1_500)).toEqual([NO_MEANING]);

  embed.mockRejectedValue(new Error('gone'));
  expect(await reader.of(['oil'], 1_500)).toEqual([null]);
});

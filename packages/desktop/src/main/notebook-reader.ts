import { setTimeout as wait } from 'node:timers/promises';
import type { NotebookMeaning } from '@bendyline/gloren';
import { type Meaning, asQuestion } from './meaning.ts';
import type { LearntPart, PartToRead } from './notebook-index.ts';
import type { ProfileStore } from './store.ts';
import { OtherModel, type TextModel } from './text-model.ts';

/** In the profile: whether the person wants to search by meaning. */
const SWITCH = 'notebook-meaning';

/** Few enough that a question in between does not wait for long. */
const PARTS_AT_ONCE = 8;
/** It rests as long as it worked, so that the computer stays quiet, but not after a download. */
const LONGEST_REST_MS = 3_000;
const WHILE_BUSY_MS = 3_000;
const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 30 * 60_000;
/** The first time, the model is downloaded meanwhile. */
const LONGEST_WORK_MS = 20 * 60_000;
const MOST_QUESTIONS = 300;

/** The notebook, as far as this needs it. */
interface Notes {
  /** How many parts there are, and how many of them were read for what they mean. */
  readonly meanings: { readonly total: number; readonly read: number };
  unread(most: number): Promise<readonly PartToRead[]>;
  learn(parts: readonly LearntPart[]): Promise<unknown>;
}

interface Options {
  readonly store: Pick<ProfileStore, 'getFact' | 'setFact'>;
  readonly model: TextModel;
  readonly notes: Notes;
  /** Its state may be another one. */
  changed(): void;
  /** An answer came too late for a search. The same search would have it now. */
  late(): void;
}

/**
 * Reads the notes for what they mean, a few at a time, and finds out the same about a question. It
 * does so only once the person turned it on. Without it, or without AI, there are still the words.
 */
export class NotebookReader {
  readonly #options: Options;
  readonly #closing = new AbortController();
  #isOn: boolean;
  /** While it rests, or waits after a failure. */
  #timer: NodeJS.Timeout | undefined;
  #isReading = false;
  #failures = 0;
  #problem: NotebookMeaning['problem'] = null;
  /** What questions mean, the latest last. */
  readonly #questions = new Map<string, Meaning>();

  constructor(options: Options) {
    this.#options = options;
    this.#isOn = options.store.getFact(SWITCH) === true;
    options.model.onChange(() => {
      if (options.model.state === 'ready') this.#plan(0);
      options.changed();
    });
  }

  get state(): NotebookMeaning {
    const { model, notes } = this.#options;
    if (!this.#isOn) return { isOn: false, percent: 0, problem: null };
    const { total, read } = notes.meanings;
    // In large steps, for every other state makes the interface load the notes again.
    const percent = read >= total ? 100 : Math.floor((read / total) * 10) * 10;
    return { isOn: true, percent, problem: model.state === 'off' ? 'no-ai' : this.#problem };
  }

  /** What it read stays with the notes, so that turning it on again is quick. */
  turn(on: boolean): void {
    this.#options.store.setFact(SWITCH, on);
    this.#isOn = on;
    this.#problem = null;
    this.#failures = 0;
    this.#questions.clear();
    this.#plan(0);
    this.#options.changed();
  }

  close(): void {
    this.#closing.abort();
    clearTimeout(this.#timer);
  }

  /** There may be something to read. */
  wake(): void {
    if (!this.#timer) this.#plan(0);
  }

  #plan(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const { total, read } = this.#options.notes.meanings;
    if (!this.#isOn || read >= total || this.#isReading || this.#closing.signal.aborted) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#read();
    }, ms);
  }

  async #read(): Promise<void> {
    const { model, notes, changed } = this.#options;
    if (model.state === 'busy') return this.#plan(WHILE_BUSY_MS);
    // It begins again when AI is there.
    if (model.state !== 'ready') return;
    this.#isReading = true;
    const began = performance.now();
    let rest = 0;
    try {
      const parts = await notes.unread(PARTS_AT_ONCE);
      if (parts.length > 0) {
        const meanings = await this.#embed(parts.map(({ input }) => input));
        await notes.learn(
          parts.flatMap(({ hash }, index) => {
            const meaning = meanings[index];
            return meaning ? [{ hash, meaning }] : [];
          }),
        );
        rest = Math.min(performance.now() - began, LONGEST_REST_MS);
      }
      this.#failures = 0;
      this.#problem = null;
    } catch (error) {
      if (!this.#closing.signal.aborted) console.warn(`[notebook] ${(error as Error).message}`);
      this.#problem = error instanceof OtherModel ? 'other-model' : 'failed';
      rest = Math.min(FIRST_WAIT_MS * 2 ** this.#failures, LONGEST_WAIT_MS);
      this.#failures += 1;
    }
    this.#isReading = false;
    if (this.#closing.signal.aborted) return;
    changed();
    this.#plan(rest);
  }

  #embed(texts: readonly string[]): Promise<readonly Meaning[]> {
    const signals = [this.#closing.signal, AbortSignal.timeout(LONGEST_WORK_MS)];
    return this.#options.model.embed(texts, AbortSignal.any(signals));
  }

  /**
   * What each of these texts means that somebody looks for. Null where nobody can tell, or not in
   * this time: then the words have to do.
   */
  async of(texts: readonly string[], withinMs: number): Promise<readonly (Meaning | null)[]> {
    const { model, notes, late } = this.#options;
    const canTell =
      this.#isOn && notes.meanings.read > 0 && (model.state === 'ready' || model.state === 'busy');
    if (!canTell) return texts.map(() => null);
    const questions = texts.map(asQuestion);
    const asked = [...new Set(questions)].filter(
      (question): question is string => question !== null && !this.#questions.has(question),
    );
    if (asked.length > 0) {
      let isLate = false;
      const answered = this.#embed(asked).then(
        (meanings) => {
          for (const [index, question] of asked.entries()) {
            const meaning = meanings[index];
            if (meaning) this.#remember(question, meaning);
          }
          if (isLate && this.#isOn && !this.#closing.signal.aborted) late();
        },
        () => {},
      );
      await Promise.race([answered, wait(withinMs, undefined, { ref: false })]);
      isLate = true;
    }
    return questions.map((question) => (question && this.#questions.get(question)) || null);
  }

  #remember(question: string, meaning: Meaning): void {
    this.#questions.set(question, meaning);
    const [oldest] = this.#questions.keys();
    if (this.#questions.size > MOST_QUESTIONS && oldest !== undefined) {
      this.#questions.delete(oldest);
    }
  }
}

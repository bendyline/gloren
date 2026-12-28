import { BGE_SMALL_EN_V15_1 } from '@bendyline/gezel-retrieval';
import { isEnglish } from './language.ts';

// What comparing meanings needs besides the index. Gezel's model turns a text into a list of numbers,
// and texts that mean the same get similar ones.

/** Gezel's own model for texts. It knows English only. */
export const MEANING = BGE_SMALL_EN_V15_1;

/** What a text means, as numbers that only compare with others of the same model. */
export type Meaning = readonly number[];

// How similar two texts have to be, from 0 to 1. Texts about different things have 0.3 to 0.55. These
// were measured with 40 posts and 84 notes, all made up. `docs/architecture.md` has the numbers.

/** How similar a note is to a post that it fits, and how similar if they share telling words, too. */
export interface Fit {
  readonly alone: number;
  readonly withWords: number;
}
/** Afterwards, a model is asked whether the note really fits. */
export const FITS_A_POST: Fit = { alone: 0.57, withWords: 0.55 };
/** Others will read it, and nobody asks again. */
export const FITS_A_DRAFT: Fit = { alone: 0.6, withWords: 0.57 };
/** What is less similar than the best by more than this is about something else. */
export const NEARLY_AS_GOOD = 0.05;
/** In a list, the person sees for themselves. */
export const WORTH_LISTING = 0.08;

/** For what the model does not understand: as good as nothing is similar to this. */
export const NO_MEANING: Meaning = Array.from({ length: MEANING.dimensions }, (_, index) =>
  index === 0 ? 1 : 0,
);

/** Less than a word, as while somebody types it. */
const TOO_SHORT = 3;

/** What to give the model for a text that somebody looks for, or null when it would not understand it. */
export function asQuestion(text: string): string | null {
  const plain = text.trim().slice(0, 2_000);
  if (plain.length < TOO_SHORT || isEnglish(plain) === false) return null;
  return `${MEANING.queryInstruction}${plain}`;
}

/**
 * About how many parts the model will cut a text into, which can be 512 at most. Its own list of
 * words is not here. For English this is right within a tenth, and rather too much than too little.
 */
export function countParts(text: string): number {
  let count = 0;
  for (const [part] of text.matchAll(
    /(?<word>[\p{Script=Latin}\p{M}]+)|\p{N}+|[^\s\p{Script=Latin}\p{M}\p{N}]/gu,
  )) {
    if (/^\p{N}/u.test(part)) count += Math.ceil(part.length / 2);
    else if (/^[\p{Script=Latin}\p{M}]/u.test(part))
      count += part.length <= 6 ? 1 : Math.ceil(part.length / 4.5);
    else count += 1;
  }
  return count;
}

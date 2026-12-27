import { QUERY_STOP_WORDS } from '@bendyline/gezel-knowledge/browser';
import type { LiveIndex, LiveSearchHit, LiveSearchOptions } from '@bendyline/gezel-retrieval';

/**
 * Search an index that may still be small. It leaves out words that are in most passages, even
 * when the others are nowhere. That is right for thousands of documents, but not for the first few.
 */
export function searchWords(
  index: LiveIndex,
  words: string,
  options: LiveSearchOptions,
): LiveSearchHit[] {
  const hits = index.search(words, options);
  if (hits.length > 0) return hits;
  const best = new Map<number, LiveSearchHit>();
  for (const word of new Set(
    words
      .toLowerCase()
      .match(/[\p{L}\p{N}_]+/gu)
      ?.slice(0, 16),
  )) {
    if (QUERY_STOP_WORDS.has(word)) continue;
    for (const hit of index.search(word, options)) {
      if (hit.score > (best.get(hit.chunk)?.score ?? 0)) best.set(hit.chunk, hit);
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, options.limit);
}

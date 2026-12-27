import { type ChangeCounts, type EntryKind, type FieldChange, changedOf } from '@bendyline/gloren';

/** Which entries the lines are about, each list in the order of its lines. */
export interface ChangedEntries {
  readonly site: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly { readonly id: string; readonly fields: readonly FieldChange[] }[];
}

/** What is different between two versions of a page: line by line, or entry by entry. */
export interface Changes {
  /** What was compared. Null for lines. */
  readonly kind: EntryKind | null;
  /** As Markdown. Long lists are cut. */
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
  /** How many there were in all. */
  readonly addedCount: number;
  readonly removedCount: number;
  readonly changedCount: number;
  /** Null for lines, and in what an older Gloren wrote. */
  readonly entries: ChangedEntries | null;
}

const MOST_LINES = 200;
const LONGEST_LINE = 500;

export function changesOf(
  kind: EntryKind | null,
  added: readonly string[],
  removed: readonly string[],
  changed: readonly string[] = [],
  entries: ChangedEntries | null = null,
): Changes {
  const cut = (lines: readonly string[]) =>
    lines
      .slice(0, MOST_LINES)
      .map((line) => (line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE)}…` : line));
  return {
    kind,
    added: cut(added),
    removed: cut(removed),
    changed: cut(changed),
    addedCount: added.length,
    removedCount: removed.length,
    changedCount: changed.length,
    entries: entries && {
      site: entries.site,
      added: entries.added.slice(0, MOST_LINES),
      removed: entries.removed.slice(0, MOST_LINES),
      changed: entries.changed.slice(0, MOST_LINES),
    },
  };
}

/** From the database. Those of an older Gloren know only lines. */
export const parseChanges = (value: unknown): Changes | null =>
  typeof value === 'string'
    ? { ...changesOf(null, [], []), ...(JSON.parse(value) as Partial<Changes>) }
    : null;

export const countsOf = ({
  kind,
  addedCount: added,
  removedCount: removed,
  changedCount: changed,
}: Changes): ChangeCounts => ({ kind, added, removed, changed });

/** For a notification. It names no entry: a page chose what they say. */
export function sayChanges(changes: Changes): string {
  if (changes.kind) return changedOf(countsOf(changes));
  const lines = (count: number) => (count === 1 ? '1 line' : `${count.toLocaleString()} lines`);
  return `${lines(changes.addedCount)} new, ${lines(changes.removedCount)} gone`;
}

const TARGET = /\]\((?:https?:|\/)[^)\s]{0,1000}\)/y;

/**
 * The text of links without their addresses. Whoever wrote the page chose the
 * line, so this goes through it once, where a single pattern could take for ever.
 */
function withoutTargets(line: string): string {
  const kept: string[] = [];
  const open: number[] = [];
  for (let at = 0; at < line.length; at += 1) {
    const character = line[at] ?? '';
    const start = character === ']' ? open.pop() : undefined;
    if (character === '[') open.push(kept.length);
    if (start !== undefined && line[at + 1] === '(') {
      TARGET.lastIndex = at;
      const target = TARGET.exec(line)?.[0];
      if (target) {
        kept[start] = '';
        at += target.length - 1;
        continue;
      }
    }
    kept.push(character);
  }
  return kept.join('');
}

/** A line as a person reads it: without the addresses of links and the marks of Markdown. */
export function plainLine(line: string): string {
  return withoutTargets(line)
    .replace(/^[\s>]*(?:#{1,6} |- |1\. )?/, '')
    .replace(/\\\|/g, '|')
    .trim();
}

/** "3 hours ago" is true again at every visit, and so no change. */
const AGO =
  /\b(?:just now|moments? ago|(?:\d+|an?|one|a few)\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?|mos?|months?|y|yrs?|years?) ago)\b/gi;

const compared = (line: string): string => plainLine(line).replace(AGO, 'ago').replace(/\s+/g, ' ');

/** What counts of a line when it is compared. Rules of tables and fences of code do not. */
function keyOf(line: string): string | null {
  const key = compared(line);
  return key && !/^(?:[|\s:-]+|`{3})$/.test(key) ? key : null;
}

function linesOf(text: string): Map<string, string> {
  const lines = new Map<string, string>();
  for (const line of text.split('\n')) {
    const key = keyOf(line);
    if (key !== null && !lines.has(key)) lines.set(key, line.trim());
  }
  return lines;
}

/**
 * Goes through the versions of a page from the last to the first, and takes from each only the
 * lines that none before it had. So every line is there once, from the last version that said it.
 */
export class LastSaid {
  /** Most lines are the same to the letter, and need no closer look. */
  readonly #lines = new Set<string>();
  readonly #keys = new Set<string>();

  /** The lines are under the headings that they had on their page. */
  take(text: string): string {
    const taken: string[] = [];
    const above: { readonly level: number; readonly line: string }[] = [];
    for (const line of text.split('\n')) {
      const isNew = this.#isNew(line);
      const level = /^#{1,6}(?= )/.exec(line)?.[0].length;
      if (level) {
        while ((above.at(-1)?.level ?? 0) >= level) above.pop();
        above.push({ level, line });
      }
      if (!isNew) continue;
      taken.push(...above.splice(0).map((heading) => heading.line));
      if (!level) taken.push(line);
    }
    return taken.join('\n');
  }

  #isNew(line: string): boolean {
    if (this.#lines.has(line)) return false;
    this.#lines.add(line);
    const key = keyOf(line);
    if (key === null || this.#keys.has(key)) return false;
    this.#keys.add(key);
    return true;
  }
}

/** Lines that only moved are no change: many lists come in another order each time. */
export function changesBetween(before: string, after: string): Changes {
  const old = linesOf(before);
  const now = linesOf(after);
  const added = [...now].flatMap(([key, line]) => (old.has(key) ? [] : [line]));
  const removed = [...old].flatMap(([key, line]) => (now.has(key) ? [] : [line]));
  return changesOf(null, added, removed);
}

export const isSame = ({ addedCount, removedCount, changedCount }: Changes): boolean =>
  addedCount + removedCount + changedCount === 0;

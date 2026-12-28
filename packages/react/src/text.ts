export function sizeOf(bytes: number): string {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Entries under the day they are from, in the order they came. */
export function byDay<T extends { readonly visitedAt: number }>(
  entries: readonly T[],
  now = new Date(),
): [string, T[]][] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  const days = new Map<string, T[]>();
  for (const entry of entries) {
    const at = entry.visitedAt;
    const day =
      at >= midnight.getTime()
        ? 'Today'
        : at >= yesterday.getTime()
          ? 'Yesterday'
          : new Date(at).toLocaleDateString([], {
              weekday: 'long',
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            });
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days];
}

export const dayOf = (at: number): string =>
  new Date(at).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });

/** Most people read about 230 words a minute on a screen. */
export function readingTime(words: number): string {
  const minutes = Math.max(1, Math.round(words / 230));
  return `${minutes} min (${words.toLocaleString()} words)`;
}

export function languageOf(tag: string): string {
  try {
    return new Intl.DisplayNames([], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export const visitsOf = ({ count, firstAt }: { count: number; firstAt: number }): string =>
  count <= 1 ? 'Your first' : `${count}, since ${dayOf(firstAt)}`;

/** As in `Today, 10:15`. */
export function whenOf(at: number, now = new Date()): string {
  const [day] = byDay([{ visitedAt: at }], now)[0] ?? [];
  const near = day === 'Today' || day === 'Yesterday';
  return `${near ? day : dayOf(at)}, ${timeOf(at)}`;
}

/** For the middle of a sentence. The names of months keep their capital. */
export const whenInText = (at: number): string =>
  whenOf(at).replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase());

export const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** As in `1 page` and `1,200 pages`. */
export const countOf = (count: number, name: string): string =>
  `${count.toLocaleString()} ${name}${count === 1 ? '' : 's'}`;

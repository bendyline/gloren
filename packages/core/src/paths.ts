// Simple patterns for the path of an address, such as `/*/status/:id`. A `*` is
// one part, whatever it says. A last `**` is all the rest, or nothing. One part
// may have a name, and is what `takeFrom` returns.

export const PATH_PATTERN =
  /^\/(?:(?:[\w.~-]+|\*|:[a-z]+)(?:\/(?:[\w.~-]+|\*|:[a-z]+))*(?:\/\*\*)?|\*\*)?$/;

const partsOf = (path: string): string[] => path.split('/').filter(Boolean);

function match(pattern: string, path: string): { taken: string | null } | null {
  const wanted = partsOf(pattern);
  const found = partsOf(path);
  const open = wanted.at(-1) === '**';
  if (open) wanted.pop();
  if (open ? found.length < wanted.length : found.length !== wanted.length) return null;
  let taken: string | null = null;
  for (const [index, part] of wanted.entries()) {
    const value = found[index] ?? '';
    if (part.startsWith(':')) taken = value;
    else if (part !== '*' && part.toLowerCase() !== value.toLowerCase()) return null;
  }
  return { taken };
}

/** Whether the path of an address fits a pattern. */
export const fitsPath = (pattern: string, path: string): boolean => match(pattern, path) !== null;

/** The part with a name, or null when the path does not fit. */
export function takeFrom(pattern: string, path: string): string | null {
  const taken = match(pattern, path)?.taken ?? null;
  try {
    return taken && decodeURIComponent(taken);
  } catch {
    return taken;
  }
}

import { createHash } from 'node:crypto';

/** One file of a saved page: the page itself, a frame in it, a style sheet, a picture or a font. */
export interface SavedFile {
  readonly url: string;
  readonly type: string;
  readonly body: Buffer;
  readonly hash: string;
}

/** `.invalid` never leads anywhere, so this cannot be the address of a real file. */
export const INLINE_FILES = 'https://gloren.invalid/';

interface Part {
  readonly type: string;
  readonly location: string;
  readonly id: string;
  readonly body: Buffer;
}

const BLANK_LINE = Buffer.from('\r\n\r\n');
const REFERENCE = /cid:((?:css|frame)-[\w-]+@mhtml\.blink)/g;
/** They would tell other sites that an old copy is being looked at. */
const HINT =
  /\brel="(?:[^"]* )?(?:dns-prefetch|preconnect|prefetch|preload|modulepreload|prerender)\b/i;

export const hashOf = (body: Buffer): string => createHash('sha256').update(body).digest('hex');

/**
 * Take a page that Chromium saved as MHTML apart into its files, the page
 * itself first. The parts that Chromium names at random, such as styles from
 * inside the page, get a name that depends on what is in them, so that the same
 * content is the same file in every version.
 */
export function filesOf(mhtml: Buffer): SavedFile[] {
  const parts = partsOf(mhtml);
  const byId = new Map(parts.flatMap((part) => (part.id ? [[part.id, part] as const] : [])));
  const done = new Map<Part, SavedFile>();
  const open = new Set<Part>();

  const finish = (part: Part): SavedFile => {
    const known = done.get(part);
    if (known) return known;
    open.add(part);
    let { body } = part;
    if (part.type === 'text/html') {
      const text = body
        .toString('latin1')
        .replace(/<link\b[^<>]*>/gi, (tag) => (HINT.test(tag) ? '' : tag))
        .replace(REFERENCE, (whole, id: string) => {
          const other = byId.get(id);
          return other && !open.has(other) ? finish(other).url : whole;
        });
      body = Buffer.from(text, 'latin1');
    }
    open.delete(part);
    const hash = hashOf(body);
    const named = part.location && !part.location.startsWith('cid:') && part === parts[0];
    const url = part.id && !named ? `${INLINE_FILES}${hash}` : part.location;
    const file = { url, type: part.type, body, hash };
    done.set(part, file);
    return file;
  };

  const files = new Map<string, SavedFile>();
  for (const file of parts.map(finish)) if (!files.has(file.url)) files.set(file.url, file);
  return [...files.values()];
}

function partsOf(mhtml: Buffer): Part[] {
  const end = mhtml.indexOf(BLANK_LINE);
  const boundary = /boundary="([^"]+)"/.exec(mhtml.toString('latin1', 0, Math.max(0, end)))?.[1];
  if (!boundary) return [];
  const line = Buffer.from(`\r\n--${boundary}`);
  const parts: Part[] = [];
  let at = mhtml.indexOf(line, end);
  while (at !== -1) {
    const start = at + line.length;
    const next = mhtml.indexOf(line, start);
    if (next === -1) break;
    const part = parsePart(mhtml.subarray(start, next));
    if (part) parts.push(part);
    at = next;
  }
  return parts;
}

function parsePart(part: Buffer): Part | null {
  const end = part.indexOf(BLANK_LINE);
  if (end === -1) return null;
  // A long header goes on in the next line, which then starts with a space.
  const head = part.toString('latin1', 0, end).replace(/\r\n[ \t]+/g, ' ');
  const header = (name: string) =>
    new RegExp(`^${name}:[ ]*(.*)$`, 'im').exec(head)?.[1]?.trim() ?? '';
  const raw = part.subarray(end + BLANK_LINE.length);
  const encoding = header('Content-Transfer-Encoding').toLowerCase();
  const location = header('Content-Location');
  return {
    type: header('Content-Type').split(';', 1)[0]?.trim().toLowerCase() ?? '',
    location,
    id: /^<(.*)>$/.exec(header('Content-ID'))?.[1] ?? /^cid:(.*)$/.exec(location)?.[1] ?? '',
    body:
      encoding === 'base64'
        ? Buffer.from(raw.toString('latin1'), 'base64')
        : encoding === 'quoted-printable'
          ? fromQuotedPrintable(raw)
          : raw,
  };
}

/** What a hexadecimal digit is worth, by its character. -1 for any other. */
const DIGITS = Int8Array.from({ length: 256 }, (_, code) =>
  '0123456789abcdef'.indexOf(String.fromCharCode(code).toLowerCase()),
);

function fromQuotedPrintable(raw: Buffer): Buffer {
  const EQUALS = 0x3d;
  const out = Buffer.allocUnsafe(raw.length);
  let length = 0;
  let from = 0;
  for (let at = raw.indexOf(EQUALS); at !== -1; at = raw.indexOf(EQUALS, from)) {
    length += raw.copy(out, length, from, at);
    const next = raw[at + 1];
    if (next === 0x0d || next === 0x0a) {
      // The line only goes on.
      from = at + (raw[at + 2] === 0x0a && next === 0x0d ? 3 : 2);
      continue;
    }
    const high = DIGITS[next ?? 0] ?? -1;
    const low = DIGITS[raw[at + 2] ?? 0] ?? -1;
    const isCode = high >= 0 && low >= 0;
    out[length] = isCode ? high * 16 + low : EQUALS;
    length += 1;
    from = isCode ? at + 3 : at + 1;
  }
  length += raw.copy(out, length, from);
  return out.subarray(0, length);
}

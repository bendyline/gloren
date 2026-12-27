import { createHash } from 'node:crypto';
import { htmlToMarkdown } from '@bendyline/squisq-formats/html';
import { plainTextToMarkdown, sanitizeUrl, stringifyMarkdown } from '@bendyline/squisq/markdown';

// What a page or a post says, as Markdown for a note.

/** A picture that the page had loaded. */
export interface LoadedPicture {
  /** As the page names it. */
  readonly url: string;
  readonly body: Uint8Array;
}

/** What was read from a page or a post. Strangers wrote all of it. */
export type Content =
  | { readonly kind: 'page'; readonly html: string; readonly url: string }
  | {
      readonly kind: 'post';
      readonly text: string;
      readonly pictures: readonly { readonly url: string; readonly alt: string }[];
    };

const LARGEST_PICTURE = 10_000_000;
const ROOM_FOR_PICTURES = 30_000_000;
const LONGEST_HTML = 8_000_000;

const startsWith = (body: Uint8Array, text: string, at = 0): boolean =>
  Buffer.from(
    body.buffer,
    body.byteOffset + at,
    Math.max(0, Math.min(text.length, body.length - at)),
  ).toString('latin1') === text;

/** By what is in it, whatever its server says. Null for all that is not surely a picture, also for SVG. */
export function pictureEnding(body: Uint8Array): string | null {
  if (startsWith(body, '\xff\xd8\xff')) return 'jpg';
  if (startsWith(body, '\x89PNG\r\n\x1a\n')) return 'png';
  if (startsWith(body, 'GIF8')) return 'gif';
  if (startsWith(body, 'RIFF') && startsWith(body, 'WEBP', 8)) return 'webp';
  if (startsWith(body, 'ftypavif', 4) || startsWith(body, 'ftypavis', 4)) return 'avif';
  return null;
}

/** Its name says what is in it, so that the same picture is there once. */
function pictureName(body: Uint8Array): string | null {
  const ending = pictureEnding(body);
  return ending && `${createHash('sha256').update(body).digest('hex').slice(0, 32)}.${ending}`;
}

export interface Written {
  /** Markdown. */
  readonly text: string;
  /** The pictures it shows, by the names that they have in the folder of pictures. */
  readonly pictures: ReadonlyMap<string, Uint8Array>;
}

/** Write a note's saved part. `folder` leads from its file to the folder of pictures. */
export function writeContent(
  content: Content,
  loaded: readonly LoadedPicture[],
  folder: string,
): Written {
  const bodies = new Map(loaded.map(({ url, body }) => [url, body]));
  const pictures = new Map<string, Uint8Array>();
  let room = ROOM_FOR_PICTURES;
  /** Where the note finds a picture: in the notebook, or still on its site. */
  const placeFor = (url: string): string | null => {
    const body = bodies.get(url);
    const name = body && body.length <= LARGEST_PICTURE ? pictureName(body) : null;
    if (!body || !name) return /^https?:/i.test(url) ? sanitizeUrl(url, 'media') : null;
    if (!pictures.has(name)) {
      if (body.length > room) return sanitizeUrl(url, 'media');
      room -= body.length;
      pictures.set(name, body);
    }
    return `${folder}${name}`;
  };

  if (content.kind === 'page') {
    const text = htmlToMarkdown(content.html, {
      baseUrl: content.url,
      dropHidden: true,
      dropTrackingPixels: true,
      layoutTables: 'unwrap',
      headMetadata: false,
      // Otherwise a page could put another text here, unchecked, than the one that people see.
      embeddedDocs: false,
      maxInputChars: LONGEST_HTML,
      oversize: 'truncate',
      images({ src, alt }) {
        const url = placeFor(src);
        return url ? { action: 'image', url, alt } : { action: 'text', text: alt };
      },
    });
    return { text: tidy(text), pictures };
  }

  const shown = content.pictures.flatMap(({ url, alt }) => {
    const place = placeFor(url);
    if (!place) return [];
    const says = alt.replace(/[\s\p{C}]+/gu, ' ').trim();
    const picture = { type: 'image', url: place, alt: says } as const;
    return [
      stringifyMarkdown({
        type: 'document',
        children: [{ type: 'paragraph', children: [picture] }],
      }),
    ];
  });
  return { text: tidy([plainTextToMarkdown(content.text), ...shown].join('\n\n')), pictures };
}

/** Lines that break off for nothing, as at the end of many a paragraph. */
const tidy = (markdown: string): string =>
  markdown
    .replace(/(?:^|\n)\\(?=\n|$)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

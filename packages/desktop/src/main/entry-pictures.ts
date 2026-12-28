import { type EntryRule, type PictureSize, ruleForKind } from '@bendyline/gloren';
import { BrowserWindow, type WebContents, nativeTheme } from 'electron';
import { z } from 'zod';
import { COPY_PREFERENCES, type OpenCopy, copySession } from './copy-session.ts';
import type { RulesFor } from './entry-rules.ts';
import { INLINE_FILES } from './mhtml.ts';
import type { PageArchive } from './page-archive.ts';
import { carveEntry, soon } from './page-text.ts';

/** How wide an entry is laid out, in CSS pixels. The interface shows it that wide at most. */
const WIDTHS: Readonly<Record<PictureSize, number>> = { narrow: 360, wide: 600 };
/** What is below that is cut off. */
const HEIGHT = 900;
/** Sharp on most screens. */
const SCALE = 2;
const QUALITY = 85;
const LOAD_MS = 10_000;
const DRAW_MS = 3_000;
/** The next entry often comes from the same copy. */
const STAY_MS = 10_000;
const MOST_KEPT = 200;

const PlaceSchema = z.object({
  x: z.number().min(0),
  y: z.number().min(0).max(HEIGHT),
  width: z.number().min(8),
  height: z.number().min(8),
});

interface Wanted {
  readonly version: number;
  readonly size: PictureSize;
  readonly rule: EntryRule;
  readonly id: string;
  done(picture: string | null): void;
}

/**
 * Shows entries as they looked: it opens the stored copy of a page out of sight, takes away all
 * but the entry, and draws that. The interface only ever gets the picture, for what is on a page
 * was written by strangers, and the interface can do more than a page may.
 */
export class EntryPictures {
  readonly #archive: PageArchive;
  readonly #rulesFor: RulesFor;
  /** Also those that are still being drawn. The oldest first. */
  readonly #pictures = new Map<string, Promise<string | null>>();
  readonly #waiting: Wanted[] = [];
  #working = false;
  #open: {
    readonly version: number;
    readonly size: PictureSize;
    readonly copy: OpenCopy;
    readonly window: BrowserWindow;
  } | null = null;
  #closing: NodeJS.Timeout | undefined;

  constructor(archive: PageArchive, rulesFor: RulesFor) {
    this.#archive = archive;
    this.#rulesFor = rulesFor;
  }

  /** A `data:` image, or null when no version has the entry any more. */
  async get(entry: number, preferred: number | null, size: PictureSize): Promise<string | null> {
    const found = await this.#archive.versionWith(entry, preferred);
    const rule = found && ruleForKind(this.#rulesFor(found.url).entries, found.kind);
    if (!found || !rule) return null;
    const { version, key: id } = found;
    const name = JSON.stringify([version, rule.kind, id, size, nativeTheme.shouldUseDarkColors]);
    const known = this.#pictures.get(name);
    if (known) return known;
    const picture = new Promise<string | null>((done) => {
      this.#waiting.push({ version, size, rule, id, done });
    });
    this.#pictures.set(name, picture);
    const [oldest] = this.#pictures.keys();
    if (oldest && this.#pictures.size > MOST_KEPT) this.#pictures.delete(oldest);
    void this.#work();
    const drawn = await picture;
    // It may only have taken too long.
    if (!drawn && this.#pictures.get(name) === picture) this.#pictures.delete(name);
    return drawn;
  }

  /** Forget all pictures, and close the window that draws them. It would keep Gloren open. */
  forget(): void {
    this.#pictures.clear();
    for (const { done } of this.#waiting.splice(0)) done(null);
    this.#close();
  }

  #close(): void {
    clearTimeout(this.#closing);
    const open = this.#open;
    this.#open = null;
    if (open && !open.window.isDestroyed()) open.window.destroy();
  }

  async #work(): Promise<void> {
    if (this.#working) return;
    this.#working = true;
    clearTimeout(this.#closing);
    for (let next = this.#next(); next; next = this.#next()) {
      next.done(await this.#draw(next).catch(() => null));
    }
    this.#working = false;
    this.#closing = setTimeout(() => this.#close(), STAY_MS).unref();
  }

  /** From the copy that is open, if possible. Else what was asked for last: that is in sight now. */
  #next(): Wanted | undefined {
    const near = this.#waiting.findIndex(
      ({ version, size }) => version === this.#open?.version && size === this.#open.size,
    );
    return this.#waiting.splice(near === -1 ? this.#waiting.length - 1 : near, 1)[0];
  }

  async #draw({ version, size, rule, id }: Wanted): Promise<string | null> {
    const contents = await this.#show(version, size);
    const place = contents && PlaceSchema.safeParse(await carveEntry(contents, rule, id)).data;
    if (!place || contents.isDestroyed()) return null;
    const x = Math.floor(place.x);
    const y = Math.floor(place.y);
    const width = Math.min(Math.ceil(place.width), WIDTHS[size] - x);
    const height = Math.min(Math.ceil(place.height), HEIGHT - y);
    if (width <= 0 || height <= 0) return null;
    const image = await soon(contents.capturePage({ x, y, width, height }), DRAW_MS);
    if (!image || image.isEmpty()) return null;
    return `data:image/jpeg;base64,${image.toJPEG(QUALITY).toString('base64')}`;
  }

  async #show(version: number, size: PictureSize): Promise<WebContents | null> {
    const open = this.#open;
    if (open?.version === version && open.size === size && !open.window.isDestroyed()) {
      return open.window.webContents;
    }
    this.#close();
    const copy = this.#archive.copyOf(version);
    if (!copy) return null;
    const window = new BrowserWindow({
      show: false,
      frame: false,
      width: WIDTHS[size],
      height: HEIGHT,
      webPreferences: {
        ...COPY_PREFERENCES,
        session: copySession('copy-pictures', () => this.#open?.copy ?? null),
        offscreen: { deviceScaleFactor: SCALE },
      },
    });
    this.#open = { version, size, copy, window };
    const { webContents: contents } = window;
    contents.setFrameRate(60);
    contents.on('will-frame-navigate', (event) => {
      if (!event.url.startsWith(INLINE_FILES)) event.preventDefault();
    });
    await soon(contents.loadURL(copy.url), LOAD_MS);
    return contents.isDestroyed() ? null : contents;
  }
}

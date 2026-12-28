/**
 * Runs inside a web page, in a world of its own that the page cannot see, and
 * writes down what a visitor can read there as Markdown. Everything it returns
 * was written by strangers.
 *
 * It is built into one file, which `page-text.ts` hands to the page.
 */
import { asksForSecret, childrenOf, isShown } from './dom.ts';

export { carve } from './carve.ts';
export { gather, pickEntries, pickPageEntry, readEntries, readPlace } from './entries.ts';
export { followMarks, marksSince } from './marks.ts';
export { followPlaces, placesMoved, postsInView, readNearby, showPost } from './places.ts';

const LONGEST = 2_000_000;
const LONGEST_LINK = 500;
const LONGEST_DATA = 200_000;

export interface PageRead {
  readonly text: string;
  readonly title: string;
  /** What the page says about itself, unchecked. */
  readonly declared: Readonly<Record<string, string>>;
  /** Its JSON-LD, each a text that parses. */
  readonly data: readonly string[];
  /** It asks for a password or a card. */
  readonly secret: boolean;
  /** The person has typed something, which a picture of the page would show. */
  readonly typed: boolean;
  /** They typed it into the page itself, as in an editor, where a copy of the page has it, too. */
  readonly writing: boolean;
}

/** Wait until the page has loaded and stays the same for a moment, but not for ever. */
export function settled(quiet: number, longest: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => wait());
    const done = () => {
      clearTimeout(timer);
      clearTimeout(end);
      observer.disconnect();
      resolve();
    };
    const wait = () => {
      clearTimeout(timer);
      if (document.readyState === 'complete') timer = setTimeout(done, quiet);
    };
    const end = setTimeout(done, longest);
    observer.observe(document, { subtree: true, childList: true, characterData: true });
    addEventListener('load', wait, { once: true });
    wait();
  });
}

/** Null when this is not a page to read, but a picture, a film or a PDF. */
export function read(): PageRead | null {
  if (!/^(?:text\/html|application\/xhtml\+xml)$/.test(document.contentType)) return null;
  const writing = isWriting();
  return {
    text: textOf(mainPart()),
    title: document.title,
    declared: declared(),
    data: structuredData(),
    secret: asksForSecret(),
    typed: writing || hasTyped(),
    writing,
  };
}

const fields = (selector: string) => [...document.querySelectorAll<HTMLInputElement>(selector)];

function hasTyped(): boolean {
  if (!navigator.userActivation?.hasBeenActive) return false;
  // What is typed into a frame of another site cannot be seen from here.
  if (document.activeElement instanceof HTMLIFrameElement) return true;
  return fields('input:not([type="hidden"]), textarea').some(
    (field) => field.value !== field.defaultValue && isShown(field),
  );
}

function isWriting(): boolean {
  if (!navigator.userActivation?.hasBeenActive) return false;
  return [...document.querySelectorAll<HTMLElement>('[contenteditable]')].some(
    (editor) => editor.isContentEditable && editor.innerText.trim() !== '' && isShown(editor),
  );
}

// What the page says about itself

export function declared(): Record<string, string> {
  const found: Record<string, string> = {};
  const add = (name: string, value: string | null | undefined) => {
    const text = value?.trim();
    if (text && !(name in found)) found[name] = text.slice(0, 1000);
  };
  const names: Readonly<Record<string, readonly string[]>> = {
    description: ['description', 'og:description'],
    author: ['author', 'article:author', 'parsely-author'],
    published: ['article:published_time', 'date', 'dc.date', 'parsely-pub-date'],
    modified: ['article:modified_time', 'og:updated_time', 'last-modified'],
    site: ['og:site_name', 'application-name'],
    kind: ['og:type'],
    image: ['og:image', 'twitter:image'],
  };
  for (const [name, tags] of Object.entries(names)) {
    for (const tag of tags) {
      const meta = document.querySelector<HTMLMetaElement>(
        `meta[name="${tag}" i], meta[property="${tag}" i]`,
      );
      add(name, meta?.content);
    }
  }
  add('canonical', document.querySelector<HTMLLinkElement>('link[rel="canonical" i]')?.href);
  add('language', document.documentElement.lang);
  return found;
}

function structuredData(): string[] {
  const found: string[] = [];
  let room = LONGEST_DATA;
  for (const script of document.querySelectorAll('script[type="application/ld+json" i]')) {
    try {
      const text = JSON.stringify(JSON.parse(script.textContent ?? ''));
      if (text.length > room) continue;
      room -= text.length;
      found.push(text);
    } catch {
      // Many sites get their own data wrong.
    }
  }
  return found;
}

// Its text

/** The part of a page that is there to be read, if the page marks one. */
export function mainPart(): Element | null {
  const { body } = document;
  if (!body) return null;
  const whole = body.innerText.length;
  let best: HTMLElement | null = null;
  let most = 0;
  const articles = document.querySelectorAll<HTMLElement>('article');
  for (const part of document.querySelectorAll<HTMLElement>('main, [role="main"], article')) {
    const { length } = part.innerText;
    // One of many articles is a part of a list, and the list is what matters.
    if (part.matches('article') && articles.length > 1 && length < whole * 0.6) continue;
    if (length > most) [best, most] = [part, length];
  }
  // A page may mark only a teaser as its main part.
  return best && (most > 500 || most * 2 > whole) ? best : body;
}

const SKIPPED = new Set(
  (
    'SCRIPT STYLE NOSCRIPT TEMPLATE SVG CANVAS VIDEO AUDIO IFRAME OBJECT EMBED ' +
    'INPUT TEXTAREA SELECT DATALIST PROGRESS METER'
  ).split(' '),
);
const CONSENT = /cookie|consent|gdpr|onetrust|didomi/i;

function isSkipped(element: Element, wholePage: boolean): boolean {
  const tag = element.tagName.toUpperCase();
  if (SKIPPED.has(tag) || element.getAttribute('aria-hidden') === 'true') return true;
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  if (wholePage && element.matches('nav, footer, [role="navigation"], [role="contentinfo"]')) {
    return true;
  }
  // A button says what it does. A long one is something to read, such as a question with an answer.
  if (tag === 'BUTTON' && !element.closest('h1, h2, h3, h4, h5, h6')) {
    if ((element.textContent ?? '').trim().length < 25) return true;
  }
  if (CONSENT.test(`${element.id} ${element.getAttribute('class') ?? ''}`)) {
    const { position } = getComputedStyle(element);
    if (position === 'fixed' || position === 'sticky' || element.matches('[role*="dialog"]')) {
      return true;
    }
  }
  return !isShown(element);
}

class Writer {
  readonly lines: string[] = [];
  /** What each further line starts with, inside lists and quotes. */
  indent = '';
  /** What only the next line starts with, such as the mark of a list. */
  mark: string | null = null;
  size = 0;
  #line = '';

  get full(): boolean {
    return this.size >= LONGEST;
  }

  add(text: string): void {
    const plain = text.replace(/\s+/g, ' ');
    this.#line += /(?:^|\s)$/.test(this.#line) ? plain.trimStart() : plain;
  }

  /** End the line. An empty one is not written. */
  end(): void {
    const text = this.#line.trim();
    this.#line = '';
    if (text) this.line(text);
  }

  line(text: string): void {
    const line = `${this.mark ?? this.indent}${text}`;
    this.mark = null;
    this.lines.push(line);
    this.size += line.length + 1;
  }

  /** An empty line, but never two. */
  gap(): void {
    this.end();
    if (this.mark === null && this.lines.length > 0 && this.lines.at(-1) !== '') {
      this.lines.push('');
    }
  }
}

function textOf(root: Element | null): string {
  if (!root) return '';
  const writer = new Writer();
  write(root, writer, root === document.body);
  writer.end();
  return writer.lines.join('\n').trim().slice(0, LONGEST);
}

function writeAll(element: Element, writer: Writer, wholePage: boolean): void {
  for (const child of childrenOf(element)) {
    if (writer.full) return;
    if (child instanceof Text) writer.add(child.data);
    else if (child instanceof Element && !isSkipped(child, wholePage)) {
      write(child, writer, wholePage);
    }
  }
}

/** The text of an element in one piece, for places where Markdown has no room for lines. */
function flat(element: Element, wholePage: boolean): string {
  const writer = new Writer();
  writeAll(element, writer, wholePage);
  writer.end();
  return writer.lines.filter(Boolean).join(' ');
}

function write(element: Element, writer: Writer, wholePage: boolean): void {
  const tag = element.tagName.toUpperCase();
  const level = /^H[1-6]$/.test(tag)
    ? Number(tag[1])
    : element.getAttribute('role') === 'heading'
      ? Math.min(6, Math.max(1, Number(element.getAttribute('aria-level')) || 2))
      : 0;
  if (level > 0) {
    const text = flat(element, wholePage);
    if (!text) return;
    writer.gap();
    writer.line(`${'#'.repeat(level)} ${text}`);
    return;
  }
  switch (tag) {
    case 'BR':
      writer.end();
      return;
    case 'HR':
      writer.gap();
      return;
    case 'IMG': {
      const image = element as HTMLImageElement;
      const text = image.alt.replace(/\s+/g, ' ').trim();
      // Smaller ones are signs beside a text that says the same.
      if (text && image.width >= 48 && image.height >= 48) writer.add(` (Image: ${text}) `);
      return;
    }
    case 'TIME':
    case 'RELATIVE-TIME': // As on GitHub.
      // "3 hours ago" says nothing later, and is different at every visit.
      writer.add(exactTime(element.getAttribute('datetime')) ?? flat(element, wholePage));
      return;
    case 'A':
      writeLink(element as HTMLAnchorElement, writer, wholePage);
      return;
    case 'CODE': {
      const text = element.textContent ?? '';
      if (text.trim()) writer.add(`\`${text.replace(/`/g, "'")}\``);
      return;
    }
    case 'PRE': {
      const text = (element as HTMLElement).innerText.trimEnd();
      if (!text) return;
      writer.gap();
      for (const line of ['```', ...text.split('\n'), '```']) writer.line(line);
      writer.gap();
      return;
    }
    case 'TABLE':
      if (writeTable(element as HTMLTableElement, writer, wholePage)) return;
      break;
    case 'LI': {
      writer.end();
      const before = writer.indent;
      const numbered = element.parentElement?.tagName === 'OL';
      writer.mark = `${writer.mark ?? before}${numbered ? '1. ' : '- '}`;
      writer.indent = `${before}  `;
      writeAll(element, writer, wholePage);
      writer.end();
      writer.indent = before;
      writer.mark = null;
      return;
    }
    case 'BLOCKQUOTE': {
      writer.gap();
      const before = writer.indent;
      writer.indent = `${before}> `;
      writeAll(element, writer, wholePage);
      writer.end();
      writer.indent = before;
      writer.gap();
      return;
    }
    case 'P':
      writer.gap();
      writeAll(element, writer, wholePage);
      writer.gap();
      return;
  }
  const { display } = getComputedStyle(element);
  if (display === 'inline' || display === 'contents') {
    writeAll(element, writer, wholePage);
    return;
  }
  // Beside each other, but not one word.
  const part = display.startsWith('inline') ? () => writer.add(' ') : () => writer.end();
  part();
  writeAll(element, writer, wholePage);
  part();
}

function writeLink(link: HTMLAnchorElement, writer: Writer, wholePage: boolean): void {
  const inside = new Writer();
  writeAll(link, inside, wholePage);
  inside.end();
  const [first, ...rest] = inside.lines.filter(Boolean);
  const text = first ?? link.getAttribute('aria-label')?.trim();
  if (!text) return;
  const samePage = link.getAttribute('href')?.startsWith('#') ?? true;
  const fits = /^https?:/.test(link.href) && link.href.length <= LONGEST_LINK;
  const heading = /^(#+ )(.*)$/.exec(text);
  const words = heading?.[2] ?? text;
  // The site's own address, at every link, would be half of the text of some pages.
  const near = link.href.startsWith(`${location.origin}/`);
  const target = (near ? link.href.slice(location.origin.length) : link.href)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  const written = samePage || !fits || words.includes('](') ? words : `[${words}](${target})`;
  if (heading) {
    writer.gap();
    writer.line(`${heading[1]}${written}`);
  } else writer.add(written);
  // A whole card can be a link. Its other lines stay lines.
  for (const line of rest) {
    writer.end();
    writer.line(line);
  }
}

/** False when the table only arranges things, and has to be read like the rest of the page. */
function writeTable(table: HTMLTableElement, writer: Writer, wholePage: boolean): boolean {
  if (/^(?:presentation|none)$/.test(table.getAttribute('role') ?? '')) return false;
  if (table.querySelector('table')) return false;
  // Without a header, uneven rows are a list, and a line for each cell shows better what changed.
  const cells = [...table.rows].flatMap((row) => (row.cells.length > 0 ? [...row.cells] : [null]));
  const uneven = cells.some((cell) => !cell || cell.colSpan > 1);
  if (uneven && !table.querySelector('th, caption')) return false;
  const rows = [...table.rows].filter((row) => row.cells.length > 0 && isShown(row));
  const columns = Math.max(0, ...rows.map(({ cells }) => cells.length));
  if (columns < 2 || rows.length < 2) return false;
  writer.gap();
  for (const [index, { cells }] of rows.entries()) {
    if (writer.full) break;
    const texts = [...cells].map((cell) => flat(cell, wholePage).replace(/\|/g, '\\|'));
    while (texts.length < columns) texts.push('');
    writer.line(`| ${texts.join(' | ')} |`);
    if (index === 0) writer.line(`|${' --- |'.repeat(columns)}`);
  }
  writer.gap();
  return true;
}

function exactTime(value: string | null): string | null {
  const text = value?.trim() ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  // Without its zone, a time could be anywhere.
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? null : `${at.toISOString().slice(0, 16)}Z`;
}

/**
 * Runs inside a web page like `reader.ts`, when the person wants to remember it, and takes out
 * what is there to be read, as HTML. Strangers wrote all of it.
 */
import { Readability } from '@mozilla/readability';
import { type PictureName, asksForSecret, childrenOf, isShown, nameOf } from './dom.ts';
import { declared, mainPart, settled } from './reader.ts';

/** Smaller ones are signs, or count visitors. */
const SMALLEST_PICTURE = 24;
const MOST_PICTURES = 200;
const LONGEST_HTML = 8_000_000;
/** Below that, there is no article. */
const SHORTEST = 300;

export interface PageFacts {
  readonly title: string;
  /** What the page says about itself, unchecked. */
  readonly declared: Readonly<Record<string, string>>;
  /** It asks for a password or a card. */
  readonly secret: boolean;
}

export interface PageCapture {
  /** Null when there is nothing to read. */
  readonly html: string | null;
  /** The pictures in it. Their `url` is what it calls them. */
  readonly pictures: readonly PictureName[];
}

const oneLine = (text: string | null | undefined): string =>
  (text ?? '').replace(/\s+/g, ' ').trim();
const isPage = () => /^(?:text\/html|application\/xhtml\+xml)$/.test(document.contentType);

export function facts(): PageFacts {
  const said = declared();
  const title = oneLine(document.title);
  // Many sites add their own name to the title. The heading has only what the page is about.
  const heading = [...document.querySelectorAll('h1')]
    .filter(isShown)
    .map((one) => oneLine(one.innerText))
    .find((text) => text.length > 2 && title.includes(text));
  return { title: heading ?? title, declared: said, secret: asksForSecret() };
}

/** Wait until the page is there, with its pictures, but not for ever. */
export async function capture(longest: number): Promise<PageCapture> {
  if (!isPage()) return { html: null, pictures: [] };
  const until = performance.now() + longest;
  await settled(400, longest / 2);
  await loadPictures(until - performance.now());
  const { main, names } = extract();
  if (!main) return { html: null, pictures: [] };
  const shown = new Set([...main.querySelectorAll('img')].map(({ src }) => src));
  return {
    html: main.innerHTML.slice(0, LONGEST_HTML),
    pictures: [...shown].flatMap((url) => names.get(url) ?? []),
  };
}

/** Pages load many pictures only when somebody scrolls to them. This asks for them now. */
async function loadPictures(longest: number): Promise<void> {
  const pictures = [...(mainPart()?.querySelectorAll('img') ?? [])].slice(0, MOST_PICTURES);
  const waiting = pictures.flatMap((picture) => {
    if (picture.loading === 'lazy') picture.loading = 'eager';
    const late = lateAddress(picture);
    if (late) picture.src = late;
    if (picture.complete && !late) return [];
    return [
      new Promise<void>((done) => {
        picture.addEventListener('load', () => done(), { once: true });
        picture.addEventListener('error', () => done(), { once: true });
      }),
    ];
  });
  await Promise.race([
    Promise.all(waiting),
    new Promise((done) => setTimeout(done, Math.max(0, longest))),
  ]);
}

/** Where a script of the page would take the picture from, while there is nothing or only a dot. */
function lateAddress(picture: HTMLImageElement): string | null {
  const { src, lazySrc, original } = picture.dataset;
  const late = src ?? lazySrc ?? original;
  const isEmpty = !picture.currentSrc || /^data:/.test(picture.currentSrc);
  if (!late || !isEmpty || !URL.canParse(late, document.baseURI)) return null;
  const { href, protocol } = new URL(late, document.baseURI);
  return /^https?:$/.test(protocol) ? href : null;
}

const textLength = (element: Element | null): number => oneLine(element?.textContent).length;

function extract(): Pick<VisibleCopy, 'main' | 'names'> {
  const { copy, main, names } = visibleCopy();
  // Readability changes what it reads.
  const rest = main?.cloneNode(true) as Element | undefined;
  let article: Element | null = null;
  try {
    const classesToPreserve = [...copy.querySelectorAll('[class^="language-"]')].map(
      ({ className }) => className,
    );
    const options = { charThreshold: SHORTEST, classesToPreserve };
    const { content } = new Readability(copy, options).parse() ?? {};
    if (content) {
      article = new DOMParser().parseFromString(content, 'text/html').body;
    }
  } catch {
    // Not every page is an article.
  }
  for (const menu of rest?.querySelectorAll(
    'nav, [role="navigation"], [role="banner"], [role="contentinfo"]',
  ) ?? []) {
    menu.remove();
  }
  // From an overview or a list, Readability takes one part and drops all others.
  const [found, all] = [textLength(article), textLength(rest ?? null)];
  const isArticle = article && found >= SHORTEST && found >= all * 0.35;
  return { main: isArticle ? article : rest && all > 0 ? rest : null, names };
}

const LEFT_OUT =
  'script, style, noscript, template, iframe, object, embed, canvas, svg, input, select, textarea, dialog';

interface VisibleCopy {
  readonly copy: Document;
  readonly main: Element | null;
  /** The pictures in it, by what the copy calls them. */
  readonly names: ReadonlyMap<string, PictureName>;
}

/**
 * The page as people see it, also what its own kinds of elements show. Hidden text is a usual way to
 * say something only to a machine.
 */
function visibleCopy(): VisibleCopy {
  const copy = document.implementation.createHTMLDocument(document.title);
  const base = copy.createElement('base');
  base.href = document.baseURI;
  copy.head.append(base);
  const live = mainPart();
  let main: Element | null = null;
  const names = new Map<string, PictureName>();
  const open: [Element, Element][] = document.body ? [[document.body, copy.body]] : [];
  for (let pair = open.pop(); pair; pair = open.pop()) {
    const [from, to] = pair;
    if (from === live) main = to;
    for (const child of childrenOf(from)) {
      if (child instanceof Text) to.append(child.data);
      if (!(child instanceof Element)) continue;
      if (child instanceof HTMLImageElement) {
        const name = nameOf(child);
        if (!says(child, name)) continue;
        names.set(name.url, name);
        to.append(pictureFor(copy, name, child.alt));
      } else if (!child.matches(LEFT_OUT) && isShown(child)) {
        // A long button is something to read, such as a question with its answer.
        if (child.matches('button') && textLength(child) < 25) continue;
        const twin = elementFor(copy, child);
        to.append(twin);
        open.push([child, twin]);
      }
    }
  }
  for (const link of copy.querySelectorAll('a[href*="#"]')) placeLink(link);
  for (const code of copy.querySelectorAll('pre, code, [class*="highlight-source-"]')) {
    markLanguage(code);
  }
  return { copy, main, names };
}

/** Few sites say that an element of their own is a block, also when there are blocks in it. */
function holdsBlocks(element: Element): boolean {
  return [...childrenOf(element)].some((child) => {
    if (!(child instanceof Element)) return false;
    const { display } = getComputedStyle(child);
    if (/^(?:inline|contents)/.test(display)) return holdsBlocks(child);
    return display !== 'none';
  });
}

/** The same element, without what is in it. One of the page's own kind becomes one that all know. */
function elementFor(copy: Document, element: Element): Element {
  if (!element.shadowRoot && !element.localName.includes('-') && element.localName !== 'slot') {
    return copy.importNode(element, false);
  }
  const { display } = getComputedStyle(element);
  const isInline = /^(?:inline|contents)/.test(display) && !holdsBlocks(element);
  const plain = copy.createElement(isInline ? 'span' : 'div');
  for (const name of ['class', 'role']) {
    const value = element.getAttribute(name);
    if (value) plain.setAttribute(name, value);
  }
  return plain;
}

/** False for a picture that says nothing, or that a note could not show or lead to. */
function says(picture: HTMLImageElement, { url }: PictureName): boolean {
  if (!/^https?:/.test(url) || !isShown(picture)) return false;
  if (!picture.complete || picture.naturalWidth === 0) return true;
  const { width, height } = picture.getBoundingClientRect();
  return width >= SMALLEST_PICTURE && height >= SMALLEST_PICTURE;
}

function pictureFor(copy: Document, { url }: PictureName, alt: string): HTMLImageElement {
  const picture = copy.createElement('img');
  picture.src = url;
  picture.alt = alt;
  return picture;
}

/** A note has no places with names in it, so a link within the page leads back to the page. */
function placeLink(link: Element): void {
  const href = link.getAttribute('href') ?? '';
  if (!URL.canParse(href, document.baseURI)) return;
  const { href: address, hash } = new URL(href, document.baseURI);
  if (!hash || address.split('#', 1)[0] !== location.href.split('#', 1)[0]) return;
  // Many headings have a sign beside them that leads to them, or lead to themselves.
  const says = (link.textContent ?? '').replace(/[\s#¶§\p{Cf}\p{Extended_Pictographic}]/gu, '');
  if (!says && !link.querySelector('img')) link.remove();
  else if (link.closest('h1, h2, h3, h4, h5, h6')) link.replaceWith(...link.childNodes);
  else link.setAttribute('href', address);
}

const LANGUAGE = /(?:^|\s)(?:(?:language|lang|highlight-source)-|brush:\s*)([\w+#.-]+)/;

/** Sites say in many ways what language some code is in. */
function markLanguage(element: Element): void {
  const language = LANGUAGE.exec(element.getAttribute('class') ?? '')?.[1];
  const code = element.matches('code') ? element : element.querySelector('pre code, code, pre');
  if (!language || !code) return;
  code.className = `language-${language}`;
  // Often it stands above the code, too, beside a button that copies it.
  const above = code.closest('pre')?.previousElementSibling;
  if (above && oneLine(above.textContent).toLowerCase() === language.toLowerCase()) above.remove();
}

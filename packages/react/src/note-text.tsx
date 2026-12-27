import type { GlorenHost } from '@bendyline/gloren';
import { MediaContext } from '@bendyline/squisq-react/hooks';
import { MarkdownRenderer } from '@bendyline/squisq-react/markdown';
import {
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  parseMarkdown,
} from '@bendyline/squisq/markdown';
import { type MouseEvent, useMemo } from 'react';

// The text of a note as people read it. Only the notebook needs it, so it is loaded with that page.

/** A picture or a drawing made from text would need rights that the interface does not have. */
const AS_CODE = ({ value }: { readonly value: string }) => (
  <pre className="squisq-md-code-block">
    <code>{value}</code>
  </pre>
);
const PLAIN_FENCES = { mermaid: AS_CODE, svg: AS_CODE };

const REMOTE = /^(?:https?:)?\/\//i;
/** Not a space, but nothing that anybody sees. */
const NOTHING = '\u2060';

type Node = MarkdownBlockNode | MarkdownInlineNode;

/**
 * The interface has no network, on purpose. So what is still on a site becomes a link to it: a picture
 * that was too large to keep, or a film.
 */
function withoutNetwork<T extends Node>(node: T, isInLink = false): T {
  if (node.type === 'image' && REMOTE.test(node.url)) {
    const text: MarkdownInlineNode = { type: 'text', value: node.alt || 'Picture' };
    const link: MarkdownInlineNode = { type: 'link', url: node.url, children: [text] };
    return (isInLink ? text : link) as T;
  }
  if (!('children' in node) || !Array.isArray(node.children)) return node;
  const children = (node.children as Node[]).map((child) =>
    withoutNetwork(child, isInLink || node.type === 'link'),
  );
  // A link that stands alone would become a player for the film it leads to.
  const isAlone = node.type === 'paragraph' && children.length === 1;
  if (isAlone) children.push({ type: 'text', value: NOTHING });
  return { ...node, children } as T;
}

export default function NoteText({
  host,
  id,
  text,
}: {
  host: GlorenHost;
  /** The note that the text is from, for its pictures. */
  id: string;
  /** Markdown. */
  text: string;
}) {
  const nodes = useMemo(
    () => parseMarkdown(text).children.map((node) => withoutNetwork(node)),
    [text],
  );
  const media = useMemo(
    () => ({
      resolveUrl: async (path: string) => (await host.getNotePicture(id, path)) ?? path,
      listMedia: async () => [],
      addMedia: async () => Promise.reject(new Error('Pictures come with their note.')),
      removeMedia: async () => {},
      dispose() {},
    }),
    [host, id],
  );
  /** The interface itself never goes anywhere. */
  const follow = (event: MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (!link || event.button > 1) return;
    event.preventDefault();
    const href = link.getAttribute('href') ?? '';
    if (/^https?:/i.test(href)) void host.go(href, 'new-tab');
    else if (href.startsWith('#')) {
      document.getElementById(href.slice(1))?.scrollIntoView({ block: 'center' });
    }
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click on it, too.
    <div className="gl-note-text" onClick={follow} onAuxClick={follow}>
      <MediaContext.Provider value={media}>
        <MarkdownRenderer nodes={nodes} htmlPolicy="strip" fenceRenderers={PLAIN_FENCES} />
      </MediaContext.Provider>
    </div>
  );
}

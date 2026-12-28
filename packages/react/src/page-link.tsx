import type { GlorenHost } from '@bendyline/gloren';
import type { ReactNode } from 'react';

/**
 * Opens a page that Gloren lists. It gets a tab of its own, because the one in front may be pinned, or
 * be the very list that the person goes through.
 */
export function PageLink({
  host,
  url,
  children,
  className,
}: {
  host: GlorenHost;
  url: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={className}
      title={url}
      onClick={(event) =>
        host.go(url, event.ctrlKey || event.metaKey || event.shiftKey ? 'new-tab' : 'own-tab')
      }
      onAuxClick={(event) => event.button === 1 && host.go(url, 'new-tab')}
    >
      {children}
    </button>
  );
}

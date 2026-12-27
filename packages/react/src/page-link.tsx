import type { GlorenHost } from '@bendyline/gloren';
import type { ReactNode } from 'react';

/** Opens an address here, or in a new tab as links on a page do. */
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
        host.go(url, event.ctrlKey || event.metaKey || event.shiftKey ? 'new-tab' : 'here')
      }
      onAuxClick={(event) => event.button === 1 && host.go(url, 'new-tab')}
    >
      {children}
    </button>
  );
}

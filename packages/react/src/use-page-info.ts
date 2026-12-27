import type { GlorenHost, PageInfo, TabState } from '@bendyline/gloren';
import { useEffect, useState } from 'react';

/** Facts about the page that shows, read again as it loads and as something about it changes. */
export function usePageInfo(
  host: GlorenHost,
  page: TabState | null,
  visible: boolean,
): PageInfo | null {
  const [info, setInfo] = useState<PageInfo | null>(null);
  const id = page?.id;
  const url = page?.url;
  // Some pages never stop loading, so what is there after the first drawing counts as well.
  const step = page?.load;

  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab may have the same address.
  useEffect(() => {
    if (!visible || !url || step === 'waiting' || step === 'receiving') return;
    let current = true;
    const read = () => {
      host.getPageInfo().then(
        (found) => current && setInfo(found),
        () => {},
      );
    };
    read();
    const unsubscribe = host.onEvent(({ kind }) => kind === 'data' && read());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [host, visible, id, url, step]);

  // What was read may be about the page before.
  return info?.url === url ? info : null;
}

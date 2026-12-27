import type { GlorenHost } from '@bendyline/gloren';
import { useCallback, useEffect, useState } from 'react';

/** Load something, and load it again when the app says that it may have changed. */
export function useData<T>(
  host: GlorenHost,
  load: () => Promise<T>,
  empty: T,
): readonly [T, () => void] {
  const [data, setData] = useState(empty);
  const read = useCallback(() => {
    load().then(setData, () => {});
  }, [load]);
  useEffect(() => {
    read();
    return host.onEvent(({ kind }) => kind === 'data' && read());
  }, [host, read]);
  return [data, read];
}

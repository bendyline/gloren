import type { GlorenHost } from '@bendyline/gloren';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Load something, and load it again when the app says that it may have changed. */
export function useData<T>(
  host: GlorenHost,
  load: () => Promise<T>,
  empty: T,
): readonly [T, () => void] {
  const [data, setData] = useState(empty);
  const asked = useRef(0);
  const read = useCallback(() => {
    asked.current += 1;
    const turn = asked.current;
    // An answer that comes late does not take the place of a newer one.
    load().then(
      (loaded) => turn === asked.current && setData(loaded),
      () => {},
    );
  }, [load]);
  useEffect(() => {
    read();
    return host.onEvent(({ kind }) => kind === 'data' && read());
  }, [host, read]);
  return [data, read];
}

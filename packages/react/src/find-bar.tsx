import type { FindState, GlorenHost } from '@bendyline/gloren';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from './icons.tsx';

export function FindBar({ host, find }: { host: GlorenHost; find: FindState }) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(find.text);

  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    focus();
    return host.onEvent((event) => event.kind === 'open-find' && focus());
  }, [host]);

  const none = text !== '' && find.text === text && find.total === 0;
  return (
    <search className="gl-bar gl-find">
      <input
        ref={input}
        type="text"
        className="gl-input"
        aria-label="Find in page"
        placeholder="Find in page"
        value={text}
        onChange={({ currentTarget }) => {
          setText(currentTarget.value);
          void host.find(currentTarget.value, true, false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') void host.closeFind();
          if (event.key === 'Enter' && text) void host.find(text, !event.shiftKey, true);
        }}
      />
      <output className="gl-find-count" data-none={none || undefined}>
        {text === '' ? '' : none ? 'Not found' : `${find.current} of ${find.total}`}
      </output>
      <IconButton
        name="up"
        label="Previous match"
        disabled={find.total === 0}
        onClick={() => host.find(text, false, true)}
      />
      <IconButton
        name="down"
        label="Next match"
        disabled={find.total === 0}
        onClick={() => host.find(text, true, true)}
      />
      <IconButton name="close" label="Close find" onClick={() => host.closeFind()} />
    </search>
  );
}

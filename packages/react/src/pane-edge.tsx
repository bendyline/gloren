import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react';

interface EdgeProps<Size> {
  readonly label: string;
  /** Which way to pull to make the pane wider. */
  readonly grows: 'right' | 'left';
  readonly size: Size;
  /** How wide the pane is now, and how wide it can be, in pixels. */
  readonly width: number;
  readonly narrowest: number;
  readonly widest: number;
  /** The size when the edge is dragged to a width, given the size before. */
  readonly dragged: (width: number, before: Size) => Size;
  /** The size after a key on the edge, or null when the key means nothing. */
  readonly keyed: (key: string) => Size | null;
  readonly doubleClicked: () => Size;
  /** `done` once the person lets go, when it is worth keeping. */
  readonly onSize: (size: Size, done: boolean) => void;
  readonly onDragging: (dragging: boolean) => void;
}

/** The gap between a pane and the stage, by which the pane is made wider or narrower. */
export function PaneEdge<Size>(props: EdgeProps<Size>) {
  const { label, grows, size, width, dragged, keyed, doubleClicked, onSize, onDragging } = props;
  /** Ends the drag that runs. */
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    stop.current?.();
    const from = event.clientX;
    let now = size;
    let released = 0;
    const listening = new AbortController();
    const end = () => {
      if (listening.signal.aborted) return;
      listening.abort();
      stop.current = null;
      onDragging(false);
      if (now !== size) onSize(now, true);
    };
    const move = ({ clientX, buttons }: PointerEvent) => {
      // Let go where nobody told us, such as outside the window. A single such move means nothing:
      // Chromium sends one when the interface is raised.
      if (buttons === 0) {
        released += 1;
        if (released > 1) end();
        return;
      }
      released = 0;
      const moved = (clientX - from) * (grows === 'right' ? 1 : -1);
      // Pressed but not moved, as in a double click.
      if (moved === 0 && now === size) return;
      now = dragged(width + moved, size);
      onSize(now, false);
    };
    // The app raises the interface over the page for the drag, or the page would take the mouse.
    // Listen to the whole window, in case the edge loses what it has captured.
    event.currentTarget.setPointerCapture(event.pointerId);
    for (const [type, listener] of [
      ['pointermove', move],
      ['pointerup', end],
      ['pointercancel', end],
    ] as const) {
      window.addEventListener(type, listener as EventListener, { signal: listening.signal });
    }
    stop.current = end;
    onDragging(true);
  };
  return (
    <hr
      className="gl-edge"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={props.narrowest}
      aria-valuemax={props.widest}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => onSize(doubleClicked(), true)}
      onKeyDown={(event) => {
        const next = keyed(event.key);
        if (next === null) return;
        event.preventDefault();
        onSize(next, true);
      }}
    />
  );
}

import type { KitDialogProps } from '@bendyline/gezel-app-kit/react';
import { useEffect, useId, useRef } from 'react';
import { IconButton } from './icons.tsx';

/** A dialog over the whole window. Only its middle scrolls, so the ways out stay in view. */
export function Dialog({ title, onClose, initialFocusRef, footer, children }: KitDialogProps) {
  const self = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const before = document.activeElement;
    if (!self.current?.open) self.current?.showModal();
    initialFocusRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, [initialFocusRef]);

  return (
    <dialog
      ref={self}
      className="gl-dialog"
      aria-labelledby={titleId}
      // On Escape, and on a click beside it.
      closedby="any"
      // However it closed, whoever opened it has to know.
      onClose={onClose}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        <IconButton name="close" label="Close" onClick={onClose} />
      </header>
      <div className="gl-dialog-body">{children}</div>
      <footer>{footer}</footer>
    </dialog>
  );
}

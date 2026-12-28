import type { CardHost, CardShown } from '@bendyline/gloren';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AdviceBody, AdviceHeading, adviceIcon, adviceName } from './advice.tsx';
import { Icon, IconButton } from './icons.tsx';

/** What fills the view of one card. The app tells it what to show, and it tells how high that is. */
export function FloatingCard({ host }: { host: CardHost }) {
  const [shown, setShown] = useState<CardShown | null>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => host.onShow(setShown), [host]);
  const isCard = shown?.form === 'card';
  // Measured without waiting for a frame, because a view that is hidden draws none.
  useLayoutEffect(() => {
    const height = root.current?.offsetHeight;
    if (isCard && height) void host.sized(height);
  });
  useEffect(() => {
    const element = root.current;
    if (!isCard || !element) return;
    // It also grows with what the person writes.
    const observer = new ResizeObserver(() => void host.sized(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [host, isCard]);
  if (!shown) return null;
  const { card, form, folds, flashes } = shown;
  if (form === 'mark') {
    return (
      <button
        type="button"
        className="gl-advice-mark"
        data-flashes={flashes || undefined}
        aria-label={`${adviceName(card)}: ${card.reason}`}
        title={card.reason}
        onClick={() => host.press({ do: 'unfold' })}
      >
        <Icon name={adviceIcon(card)} />
      </button>
    );
  }
  return (
    <article
      ref={root}
      className="gl-advice"
      data-flashes={flashes || undefined}
      aria-label={adviceName(card)}
    >
      <header>
        <AdviceHeading card={card} />
        <IconButton
          name={folds ? 'minus' : 'close'}
          label={folds ? 'Make small' : card.kind === 'ask' ? 'Not now' : 'Dismiss'}
          onClick={() => host.press({ do: folds ? 'fold' : 'dismiss' })}
        />
      </header>
      {/* The same page shows one card after another. */}
      <AdviceBody key={card.id} card={card} press={(press) => host.press(press)} />
    </article>
  );
}

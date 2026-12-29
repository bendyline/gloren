import type { GlorenHost, TabNotice, TabState, WindowState } from '@bendyline/gloren';
import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Icon, SiteIcon } from './icons.tsx';
import { whenInText } from './text.ts';

/**
 * The tabs, one below the other, at the left of the page, and the pinned ones above the others.
 * Collapsed, they are a toolbar of icons.
 */
export function TabPane({ host, state }: { host: GlorenHost; state: WindowState }) {
  const pinned = state.tabs.filter((tab) => tab.pin);
  const others = state.tabs.filter((tab) => !tab.pin);
  const shared = { host, activeId: state.activeId };
  return (
    <nav className="gl-pane" aria-label="Tabs">
      {state.kind === 'private' && <p className="gl-private">Private</p>}
      {pinned.length > 0 && <TabList {...shared} pinned tabs={pinned} start={0} />}
      {others.length > 0 && <TabList {...shared} tabs={others} start={pinned.length} />}
      <button
        type="button"
        className="gl-new-tab"
        aria-label="New tab"
        title="New tab"
        onClick={() => host.newTab()}
      >
        <Icon name="plus" />
        <span>New tab</span>
      </button>
    </nav>
  );
}

/** Tabs that can be dragged to another place among themselves, and nowhere else. */
function TabList({
  host,
  activeId,
  pinned = false,
  tabs,
  start,
}: {
  host: GlorenHost;
  activeId: string | null;
  pinned?: boolean;
  tabs: readonly TabState[];
  /** How many tabs of the window come before these. */
  start: number;
}) {
  const [dragged, setDragged] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);

  const endDrag = () => {
    setDragged(null);
    setTarget(null);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    const tab = dragged === null ? undefined : tabs[dragged];
    if (tab && target !== null) void host.moveTab(tab.id, start + target);
    endDrag();
  };
  const leave = ({ currentTarget, relatedTarget }: DragEvent) => {
    if (!currentTarget.contains(relatedTarget as Node | null)) setTarget(null);
  };
  /** The side of the tab under the mouse on which the dragged one would land. */
  const landing = (index: number) => {
    if (dragged === null || target !== index || dragged === index) return undefined;
    return dragged < index ? 'below' : 'above';
  };
  return (
    <div
      className="gl-tabs"
      role="tablist"
      data-pinned={pinned || undefined}
      aria-label={pinned ? 'Pinned tabs' : 'Tabs'}
      aria-orientation="vertical"
      onDragOver={(event) => dragged !== null && event.preventDefault()}
      onDragLeave={leave}
      onDrop={drop}
    >
      {tabs.map((tab, index) => (
        <Tab
          key={tab.id}
          host={host}
          tab={tab}
          active={tab.id === activeId}
          landing={landing(index)}
          onDragStart={() => setDragged(index)}
          onDragOver={() => dragged !== null && setTarget(index)}
          onDragEnd={endDrag}
        />
      ))}
    </div>
  );
}

function Tab({
  host,
  tab,
  active,
  landing,
  ...drag
}: {
  host: GlorenHost;
  tab: TabState;
  active: boolean;
  landing: 'above' | 'below' | undefined;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
}) {
  const self = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) self.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const steps: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 };
    const step = steps[event.key];
    // From the pinned tabs to the others, too.
    const pane = event.currentTarget.closest('nav');
    const all = [...(pane?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const next = step && all[all.indexOf(event.currentTarget) + step];
    if (next) {
      event.preventDefault();
      next.focus();
    }
    if (event.key === 'Delete') void host.closeTab(tab.id);
  };
  const { notice, pin } = tab;
  const { title } = pin ?? tab;
  const news = notice && sayNotice(notice, pin !== null);
  /** What a click shows is what the tab says. The shortcuts for tabs leave a pinned one where it is. */
  const onClick = () => {
    if (pin && !tab.atPin) void host.goToPin(tab.id);
    else if (!active) void host.activateTab(tab.id);
  };
  return (
    <div
      ref={self}
      className="gl-tab"
      data-active={active || undefined}
      data-landing={landing}
      data-audible={(tab.audible && !tab.muted) || undefined}
      data-notice={notice?.kind}
      draggable
      {...drag}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        aria-label={news ? `${title}, ${news}` : undefined}
        title={news ? `${title}\n${news}` : title}
        className="gl-tab-main"
        // On the way down, as in other browsers, and before the page can lose the focus.
        onMouseDown={(event) => event.button === 0 && !active && host.activateTab(tab.id)}
        onClick={onClick}
        onAuxClick={(event) => event.button === 1 && host.closeTab(tab.id)}
        onContextMenu={({ clientX, clientY }) => host.showTabMenu(tab.id, clientX, clientY)}
        onKeyDown={onKeyDown}
      >
        <TabIcon tab={tab} />
        <span className="gl-tab-title">{title}</span>
        {notice && (
          <span className="gl-tab-notice" aria-hidden="true">
            {notice.kind === 'unread' && (notice.count > 99 ? '99+' : notice.count)}
          </span>
        )}
      </button>
      {(tab.audible || tab.muted) && (
        <button
          type="button"
          className="gl-tab-button"
          aria-label={tab.muted ? `Unmute ${title}` : `Mute ${title}`}
          onClick={() => host.setMuted(tab.id, !tab.muted)}
        >
          <Icon name={tab.muted ? 'muted' : 'sound'} />
        </button>
      )}
      <button
        type="button"
        className="gl-tab-button"
        aria-label={`Close ${title}`}
        tabIndex={-1}
        onClick={() => host.closeTab(tab.id)}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

/** Null where the title says it already. That of a pinned tab has no number. */
function sayNotice(notice: TabNotice, isPinned: boolean): string | null {
  if (notice.kind === 'asks') return 'waits for your answer';
  if (notice.kind === 'changed') return `changed ${whenInText(notice.at)}`;
  return isPinned ? `${notice.count} new` : null;
}

/** Of a pinned tab, it stays the same while pages load or fail. */
function TabIcon({ tab }: { tab: TabState }) {
  const { pin } = tab;
  if (pin) return pin.internal ? <Icon name="dawn" /> : <SiteIcon icon={pin.icon} />;
  if (tab.load !== 'idle' && !tab.internal) return <span className="gl-spinner" />;
  if (tab.internal) return <Icon name="dawn" />;
  if (tab.problem) return <Icon name="insecure" />;
  return <SiteIcon icon={tab.icon} />;
}

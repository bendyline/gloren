import type { AiHost } from '@bendyline/gezel-app-kit';
import type { GlorenHost, Settings, TabState, WindowState } from '@bendyline/gloren';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AddressBar } from './address-bar.tsx';
import { FindBar } from './find-bar.tsx';
import { Icon, IconButton } from './icons.tsx';
import { InternalPageView } from './pages.tsx';
import { PaneEdge } from './pane-edge.tsx';
import {
  type PaneSize,
  TOOLBAR_WIDTH,
  TOOLBOX_NARROWEST,
  TOOLBOX_USUAL,
  afterKey,
  draggedTo,
  fitToolbox,
  toolboxAfterKey,
  toolboxWidest,
  widest,
} from './pane-size.ts';
import { Problem } from './problem.tsx';
import { RequestBar } from './request-bar.tsx';
import { TabPane } from './tab-pane.tsx';
import { Toolbox } from './toolbox.tsx';

export interface BrowserProps {
  readonly host: GlorenHost;
  readonly ai: AiHost;
  readonly first: WindowState;
  /** How the person left the tabs and the toolbox. */
  readonly pane: PaneSize & Pick<Settings, 'toolboxWidth' | 'toolboxOpen'>;
}

/** In a narrower window the tabs are always a toolbar, to leave room for the page. */
const NARROW = window.matchMedia('(max-width: 760px)');

/**
 * All of a window but the web page. The page has a stage of its own, raised above a quiet frame: the
 * title bar, which is also the toolbar, the tabs at the left, and the toolbox at the right.
 */
export function Browser({ host, ai, first, pane }: BrowserProps) {
  const [state, setState] = useState(first);
  /** Once opened it stays, out of sight, so that a conversation in it does too. */
  const [toolbox, setToolbox] = useState<'never' | 'closed' | 'open'>(
    pane.toolboxOpen && first.kind !== 'popup' ? 'open' : 'never',
  );
  const toggleToolbox = () => setToolbox((now) => (now === 'open' ? 'closed' : 'open'));
  const [suggesting, setSuggesting] = useState(false);
  const [paneSize, setPaneSize] = useState<PaneSize>(pane);
  const [toolboxWidth, setToolboxWidth] = useState(pane.toolboxWidth);
  const [resizing, setResizing] = useState(false);
  /** What the collection should look for as it opens. */
  const [asked, setAsked] = useState('');
  /** Which note the notebook should show as it opens. */
  const [note, setNote] = useState<string | null>(null);
  const openNote = (id: string) => {
    setNote(id);
    void host.run('notebook');
  };
  const noteShown = useCallback(() => setNote(null), []);
  const narrow = useNarrow();
  const stage = useRef<HTMLDivElement>(null);
  const tab = state.tabs.find(({ id }) => id === state.activeId) ?? null;

  useEffect(
    () =>
      host.onEvent((event) => {
        if (event.kind === 'window') setState(event.state);
        if (event.kind === 'toggle-toolbox') {
          setToolbox((now) => (now === 'open' ? 'closed' : 'open'));
        }
      }),
    [host],
  );
  useInsets(host, stage);
  useEffect(() => {
    // As with the widths, a private window changes nothing in the profile.
    if (toolbox === 'never' || first.kind !== 'normal') return;
    void host.changeSettings({ toolboxOpen: toolbox === 'open' });
  }, [host, toolbox, first.kind]);
  // While the edge of the pane is dragged, the mouse may run ahead and over the page.
  useRaised(host, suggesting || resizing);

  const isPopup = state.kind === 'popup';
  const compact = narrow || paneSize.paneCollapsed;
  const resize = ({ paneWidth, paneCollapsed }: PaneSize, done: boolean) => {
    setPaneSize({ paneWidth, paneCollapsed });
    // A private window changes nothing in the profile.
    if (done && state.kind === 'normal') void host.changeSettings({ paneWidth, paneCollapsed });
  };
  const resizeToolbox = (width: number, done: boolean) => {
    setToolboxWidth(width);
    if (done && state.kind === 'normal') void host.changeSettings({ toolboxWidth: width });
  };
  const size = {
    '--gl-toolbox-width': `min(${toolboxWidth}px, max(${TOOLBOX_NARROWEST}px, 40vw))`,
    '--gl-pane-width': compact ? `${TOOLBAR_WIDTH}px` : `min(${paneSize.paneWidth}px, 40vw)`,
  };
  return (
    <div
      className="gl-window"
      style={size as CSSProperties}
      data-compact={compact || undefined}
      data-resizing={resizing || undefined}
      data-toolbox={toolbox === 'open' || undefined}
      data-kind={state.kind}
      data-platform={state.platform}
      data-full-screen={state.windowFullScreen || undefined}
    >
      <header className="gl-titlebar">
        {isPopup ? (
          tab && <PopupAddress host={host} tab={tab} />
        ) : (
          <Toolbar
            host={host}
            state={state}
            tab={tab}
            toolbox={toolbox === 'open'}
            onToolbox={toggleToolbox}
            onSuggesting={setSuggesting}
            onNote={openNote}
          />
        )}
      </header>
      <div className="gl-below">
        {!isPopup && <TabPane host={host} state={state} />}
        {!isPopup &&
          (narrow ? (
            <div className="gl-edge" />
          ) : (
            <PaneEdge
              label="Width of the tabs"
              grows="right"
              size={paneSize}
              width={paneSize.paneCollapsed ? TOOLBAR_WIDTH : paneSize.paneWidth}
              narrowest={TOOLBAR_WIDTH}
              widest={widest(window.innerWidth)}
              dragged={(width, before) => draggedTo(width, before, window.innerWidth)}
              keyed={(key) => afterKey(key, paneSize, window.innerWidth)}
              doubleClicked={() => ({ ...paneSize, paneCollapsed: !paneSize.paneCollapsed })}
              onSize={resize}
              onDragging={setResizing}
            />
          ))}
        <div className="gl-column">
          {tab?.requests[0] && <RequestBar key={tab.requests[0].id} host={host} tab={tab} />}
          {state.find && <FindBar host={host} find={state.find} />}
          <Horizon tab={tab} />
          <div ref={stage} className="gl-stage">
            <Content
              host={host}
              state={state}
              tab={tab}
              asked={asked}
              onAsked={() => setAsked('')}
              note={note}
              onNote={noteShown}
            />
          </div>
        </div>
        {!isPopup &&
          (toolbox === 'open' ? (
            <PaneEdge
              label="Width of the toolbox"
              grows="left"
              size={toolboxWidth}
              width={fitToolbox(toolboxWidth, window.innerWidth)}
              narrowest={TOOLBOX_NARROWEST}
              widest={toolboxWidest(window.innerWidth)}
              dragged={(width) => fitToolbox(width, window.innerWidth)}
              keyed={(key) => toolboxAfterKey(key, toolboxWidth, window.innerWidth)}
              doubleClicked={() => TOOLBOX_USUAL}
              onSize={resizeToolbox}
              onDragging={setResizing}
            />
          ) : (
            <div className="gl-edge" />
          ))}
        {toolbox !== 'never' && (
          <aside className="gl-side" aria-label="Toolbox" hidden={toolbox !== 'open'}>
            <Toolbox
              host={host}
              ai={ai}
              tab={tab}
              kind={state.kind}
              visible={toolbox === 'open'}
              onClose={toggleToolbox}
              onCollection={(search) => {
                setAsked(search);
                void host.run('collection');
              }}
              onNote={openNote}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

/** Lies in the title bar. Around the address and before the window buttons is room to drag the window. */
function Toolbar({
  host,
  state,
  tab,
  toolbox,
  onToolbox,
  onSuggesting,
  onNote,
}: {
  host: GlorenHost;
  state: WindowState;
  tab: TabState | null;
  toolbox: boolean;
  onToolbox: () => void;
  onSuggesting: (open: boolean) => void;
  onNote: (id: string) => void;
}) {
  return (
    <div className="gl-toolbar" role="toolbar" aria-label="Navigation">
      <div className="gl-steps">
        <IconButton
          name="back"
          label="Back"
          disabled={!tab?.canGoBack}
          onClick={() => host.goBack()}
        />
        <IconButton
          name="forward"
          label="Forward"
          disabled={!tab?.canGoForward}
          onClick={() => host.goForward()}
        />
        {tab && tab.load !== 'idle' ? (
          <IconButton name="stop" label="Stop loading" onClick={() => host.stop()} />
        ) : (
          <IconButton
            name="reload"
            label="Reload"
            disabled={!tab || tab.internal !== null}
            onClick={() => host.reload()}
          />
        )}
      </div>
      <AddressBar
        key={tab?.id}
        host={host}
        tab={tab}
        isPrivate={state.kind === 'private'}
        onSuggesting={onSuggesting}
        onNote={onNote}
      />
      <div className="gl-actions">
        <DownloadsButton host={host} running={state.downloadsRunning} />
        <IconButton name="toolbox" label="Toolbox" pressed={toolbox} onClick={onToolbox} />
        <IconButton
          name="menu"
          label="Menu"
          onClick={({ currentTarget }) => {
            const { left, right, bottom } = currentTarget.getBoundingClientRect();
            void host.showMainMenu(left, right, bottom + 4);
          }}
        />
      </div>
    </div>
  );
}

/** What fills the place of the web page when no web page does. */
function Content({
  host,
  state,
  tab,
  asked,
  onAsked,
  note,
  onNote,
}: {
  host: GlorenHost;
  state: WindowState;
  tab: TabState | null;
  asked: string;
  onAsked: () => void;
  note: string | null;
  onNote: () => void;
}) {
  if (tab?.internal) {
    return (
      <main className="gl-page">
        <InternalPageView
          page={tab.internal}
          host={host}
          kind={state.kind}
          asked={asked}
          onAsked={onAsked}
          note={note}
          onNote={onNote}
        />
      </main>
    );
  }
  if (tab?.problem) {
    return (
      <main className="gl-page">
        <Problem key={tab.problem.url} host={host} problem={tab.problem} />
      </main>
    );
  }
  // The web page lies over this, or shows through it.
  return null;
}

/** How far the page is, as light that comes up behind the stage. Electron tells the step, so it only creeps in between. */
function Horizon({ tab }: { tab: TabState | null }) {
  const load = tab?.internal ? 'idle' : (tab?.load ?? 'idle');
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: there is nothing to do with it.
    <div
      key={tab?.id}
      className="gl-horizon"
      data-load={load}
      role="progressbar"
      aria-label="Page load"
      aria-hidden={load === 'idle'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={{ idle: 100, waiting: 20, receiving: 50, rendering: 80 }[load]}
    />
  );
}

function DownloadsButton({ host, running }: { host: GlorenHost; running: number }) {
  return (
    <IconButton
      name="download"
      label={running > 0 ? `Downloads, ${running} running` : 'Downloads'}
      onClick={() => host.run('downloads')}
    >
      {running > 0 && <span className="gl-badge">{running}</span>}
    </IconButton>
  );
}

/** A pop-up always says whose it is, so that a page cannot pass for another. */
function PopupAddress({ host, tab }: { host: GlorenHost; tab: TabState }) {
  const secure = tab.security === 'secure';
  return (
    <button
      type="button"
      className="gl-popup-address"
      onClick={({ currentTarget }) => {
        const { left, bottom } = currentTarget.getBoundingClientRect();
        void host.showSiteMenu(left, bottom + 4);
      }}
    >
      <Icon name={secure ? 'secure' : 'insecure'} />
      <strong>{URL.canParse(tab.url) ? new URL(tab.url).host : tab.url}</strong>
      <span>{tab.title}</span>
    </button>
  );
}

/** Tell the app how much room the interface takes on each side of the page, whenever that changes. */
function useInsets(host: GlorenHost, stage: React.RefObject<HTMLElement>) {
  useLayoutEffect(() => {
    const place = stage.current;
    if (!place) return;
    let last = '';
    const measure = () => {
      const { top, left, right, bottom } = place.getBoundingClientRect();
      const insets = {
        top,
        left,
        right: window.innerWidth - right,
        bottom: window.innerHeight - bottom,
      };
      if (JSON.stringify(insets) === last) return;
      last = JSON.stringify(insets);
      void host.setInsets(insets);
    };
    // Whatever comes or goes around the page changes its size.
    const observer = new ResizeObserver(measure);
    observer.observe(place);
    return () => observer.disconnect();
  }, [host, stage]);
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(NARROW.matches);
  useEffect(() => {
    const look = () => setNarrow(NARROW.matches);
    NARROW.addEventListener('change', look);
    return () => NARROW.removeEventListener('change', look);
  }, []);
  return narrow;
}

/** Raise the interface over the page while a list or a dialog of its own hangs over it. */
function useRaised(host: GlorenHost, suggesting: boolean) {
  const [dialog, setDialog] = useState(false);
  useEffect(() => {
    const look = () => setDialog(document.querySelector('dialog[open]') !== null);
    const observer = new MutationObserver(look);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => observer.disconnect();
  }, []);
  const raised = suggesting || dialog;
  useEffect(() => {
    void host.setOverlay(raised);
  }, [host, raised]);
}

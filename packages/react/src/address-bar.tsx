import {
  type Destination,
  type GlorenHost,
  INTERNAL_TITLES,
  SEARCH_ENGINES,
  type SearchEngineId,
  type Suggestion,
  type TabState,
  addressParts,
  interpretAddress,
} from '@bendyline/gloren';
import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon, IconButton, type IconName, SiteIcon } from './icons.tsx';
import { StarPanel } from './page-note.tsx';

interface Choice {
  readonly key: string;
  readonly icon: IconName | { readonly site: string | null };
  readonly title: string;
  readonly detail: string;
  readonly text: string;
  readonly tabId?: string | undefined;
}

export function AddressBar({
  host,
  tab,
  isPrivate,
  isMac,
  onSuggesting,
  onNote,
}: {
  host: GlorenHost;
  tab: TabState | null;
  isPrivate: boolean;
  isMac: boolean;
  /** Something hangs from the address, over the page. */
  onSuggesting: (open: boolean) => void;
  /** Open the notebook with a note. */
  onNote: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  /** What the person types. Null while the bar shows where the tab is. */
  const [typed, setTyped] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [engine, setEngine] = useState<SearchEngineId>('duckduckgo');
  const [found, setFound] = useState<readonly Suggestion[]>([]);
  const [chosen, setChosen] = useState(0);

  // A new tab says so by its page. Its address would only be in the way.
  const address = !tab || tab.internal === 'newtab' ? '' : tab.url;
  const choices = typed?.trim() ? choicesFor(typed, engine, found) : [];
  const open = focused && choices.length > 0;
  const canRemember = !isPrivate && tab !== null && !tab.internal && !tab.problem;
  /** The page whose note hangs from the star. */
  const [starred, setStarred] = useState<string | null>(null);
  const showsStar = canRemember && starred === tab.url && !open;
  const closeStar = useCallback(() => setStarred(null), []);

  useEffect(() => onSuggesting(open || showsStar), [open, showsStar, onSuggesting]);
  const url = tab?.url ?? null;
  useEffect(
    () => host.onEvent((event) => event.kind === 'remembered' && setStarred(url)),
    [host, url],
  );
  useEffect(() => () => onSuggesting(false), [onSuggesting]);

  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    if (tab?.internal === 'newtab') focus();
    return host.onEvent((event) => event.kind === 'focus-address' && focus());
  }, [host, tab?.internal]);

  useEffect(() => {
    if (!typed?.trim()) return setFound([]);
    let current = true;
    host.suggest(typed).then(
      (suggestions) => current && setFound(suggestions),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [host, typed]);

  const leave = () => {
    setTyped(null);
    setChosen(0);
    void host.focusPage();
    input.current?.blur();
  };
  /** A pinned tab keeps its page, and only loads it again. One that is still empty has none. */
  const keepsPage = !!tab?.pinned && tab.internal !== 'newtab';
  const go = (text: string, inNewTab: boolean) =>
    host.go(text, inNewTab || (keepsPage && text.trim() !== address) ? 'new-tab' : 'here');
  const take = (choice: Choice | undefined, inNewTab: boolean) => {
    if (!choice) return;
    if (choice.tabId) void host.activateTab(choice.tabId);
    else void go(choice.text, inNewTab);
    leave();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (choices.length > 0) take(choices[chosen], event.altKey);
      else if (address) {
        void go(address, event.altKey);
        leave();
      }
    } else if (event.key === 'Escape') {
      if (typed === null) leave();
      setTyped(null);
      requestAnimationFrame(() => input.current?.select());
    } else if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setChosen((chosen + step + choices.length) % choices.length);
    }
  };

  const parts = addressParts(address);
  return (
    <div className="gl-address" data-open={open || undefined}>
      {tab && <SiteLabel host={host} tab={tab} />}
      <div className="gl-address-field">
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Address and search"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${chosen}` : undefined}
          placeholder={
            isPrivate ? 'Search or type an address, privately' : 'Search or type an address'
          }
          spellCheck={false}
          autoComplete="off"
          value={typed ?? address}
          onChange={({ currentTarget }) => {
            setTyped(currentTarget.value);
            setChosen(0);
          }}
          onFocus={({ currentTarget }) => {
            setFocused(true);
            currentTarget.select();
            host.getSettings().then(
              ({ searchEngine }) => setEngine(searchEngine),
              () => {},
            );
          }}
          onBlur={() => {
            setFocused(false);
            setTyped(null);
            setChosen(0);
          }}
          // The click that gives the focus must not take the selection away again.
          onMouseUp={(event) => {
            const { selectionStart, selectionEnd } = event.currentTarget;
            if (selectionStart === selectionEnd && typed === null) event.currentTarget.select();
          }}
          onKeyDown={onKeyDown}
          data-covered={(!focused && address !== '') || undefined}
        />
        {!focused && address !== '' && (
          <span className="gl-address-shown" aria-hidden="true">
            {parts.before}
            <strong>{parts.host}</strong>
            {parts.after}
          </span>
        )}
      </div>
      {tab && tab.zoom !== 1 && (
        <span
          className="gl-zoom"
          title={`This page is zoomed. ${isMac ? 'Cmd' : 'Ctrl'}+0 resets it to 100%.`}
        >
          {Math.round(tab.zoom * 100)}%
        </span>
      )}
      {tab && (tab.pinned || tab.internal !== 'newtab') && (
        <IconButton
          name="pin"
          // Off again once the person went on to another page, so that they can pin that one, too.
          label={tab.atPin ? 'Unpin this page' : 'Pin this page'}
          filled={tab.atPin}
          pressed={tab.atPin}
          onClick={() => host.setPinned(tab.id, !tab.atPin)}
        />
      )}
      {canRemember && (
        <span className="gl-star" data-star>
          <IconButton
            name="star"
            label={tab.remembered ? 'In your notebook' : 'Remember this page'}
            filled={tab.remembered}
            pressed={tab.remembered}
            onClick={() => (showsStar ? closeStar() : host.run('remember'))}
          />
        </span>
      )}
      {showsStar && (
        <StarPanel
          host={host}
          page={tab}
          onNote={(id) => {
            closeStar();
            onNote(id);
          }}
          onClose={closeStar}
        />
      )}
      {open && (
        // The text keeps the focus, so a click must not take it.
        <div
          id={listId}
          className="gl-choices"
          // biome-ignore lint/a11y/useSemanticElements: the list belongs to a combobox, where a select cannot be.
          role="listbox"
          aria-label="Suggestions"
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
        >
          {choices.map((choice, index) => (
            <div
              key={choice.key}
              id={`${listId}-${index}`}
              className="gl-choice"
              // biome-ignore lint/a11y/useSemanticElements: the list belongs to a combobox, where a select cannot be.
              role="option"
              tabIndex={-1}
              aria-selected={index === chosen}
              onMouseMove={() => index !== chosen && setChosen(index)}
              onClick={(event) => take(choice, event.ctrlKey || event.metaKey)}
              onKeyDown={onKeyDown}
            >
              {typeof choice.icon === 'string' ? (
                <Icon name={choice.icon} />
              ) : (
                <SiteIcon icon={choice.icon.site} />
              )}
              <span className="gl-choice-title">{choice.title}</span>
              <span className="gl-choice-detail">{choice.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The typed text itself comes first, so that Enter always does what the person wrote. */
export function choicesFor(
  typed: string,
  engine: SearchEngineId,
  found: readonly Suggestion[],
): Choice[] {
  const destination = interpretAddress(typed, engine);
  if (!destination) return [];
  const first: Choice = { key: 'typed', text: typed, ...describe(destination, typed, engine) };
  return [
    first,
    ...found
      .filter(({ url }) => destination.kind !== 'web' || url !== destination.url)
      .map(
        ({ kind, url, title, icon, tabId }): Choice => ({
          key: `${kind} ${tabId ?? url}`,
          icon: kind === 'bookmark' && !icon ? 'star' : { site: icon },
          title: title || shortAddress(url),
          detail: kind === 'open-tab' ? 'Switch to this tab' : shortAddress(url),
          text: url,
          tabId,
        }),
      ),
  ];
}

const shortAddress = (url: string) => {
  const { host, after } = addressParts(url);
  return host + after;
};

function describe(destination: Destination, typed: string, engine: SearchEngineId) {
  switch (destination.kind) {
    case 'web':
      return { icon: 'page', title: shortAddress(destination.url), detail: 'Open' } as const;
    case 'search':
      return {
        icon: 'search',
        title: typed.trim(),
        detail: `Search with ${SEARCH_ENGINES[engine].name}`,
      } as const;
    case 'internal':
      return { icon: 'dawn', title: INTERNAL_TITLES[destination.page], detail: 'Gloren' } as const;
    case 'external':
      return { icon: 'forward', title: destination.url, detail: 'Open in another app' } as const;
    case 'refused':
      return {
        icon: 'insecure',
        title: destination.url,
        detail: 'Gloren cannot open this',
      } as const;
  }
}

/** Whether the connection can be trusted, in a word. A click tells more. */
function SiteLabel({ host, tab }: { host: GlorenHost; tab: TabState }) {
  if (tab.security === 'internal') {
    return (
      <span className="gl-site" data-security="internal">
        <Icon name={tab.internal === 'newtab' || !tab.internal ? 'search' : 'dawn'} />
      </span>
    );
  }
  const [icon, label]: [IconName, string] =
    tab.security === 'secure'
      ? ['secure', 'Site information, secure']
      : tab.security === 'unknown'
        ? ['page', 'Site information']
        : ['insecure', 'Site information, not secure'];
  return (
    <button
      type="button"
      className="gl-site"
      data-security={tab.security}
      aria-label={label}
      onClick={({ currentTarget }) => {
        const { left, bottom } = currentTarget.getBoundingClientRect();
        void host.showSiteMenu(left, bottom + 6);
      }}
    >
      <Icon name={icon} />
      {icon === 'insecure' && 'Not secure'}
    </button>
  );
}

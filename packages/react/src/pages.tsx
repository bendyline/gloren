import {
  type AppInfo,
  type Bookmark,
  type Clearable,
  type Download,
  type DownloadAction,
  type GlorenHost,
  type HistoryEntry,
  type InternalPage,
  SEARCH_ENGINES,
  type SearchEngineId,
  type Settings,
  type SiteRule,
  type WindowState,
  addressParts,
} from '@bendyline/gloren';
import { useCallback, useEffect, useState } from 'react';
import { AiAccessChecks } from './ai-access.tsx';
import { CollectionPage } from './collection.tsx';
import { SiteIcon } from './icons.tsx';
import { NotebookPage, NotebookSettings } from './notebook.tsx';
import { PageLink } from './page-link.tsx';
import { wishOf } from './request-bar.tsx';
import { byDay, sizeOf, timeOf } from './text.ts';
import { useData } from './use-data.ts';
import { VersionSettings } from './versions.tsx';

export function InternalPageView({
  page,
  host,
  kind,
  asked,
  onAsked,
  note,
  onNote,
}: {
  page: InternalPage;
  host: GlorenHost;
  kind: WindowState['kind'];
  /** What to show of the collection. */
  asked: string;
  onAsked: () => void;
  /** Which note to show of the notebook. */
  note: string | null;
  onNote: () => void;
}) {
  switch (page) {
    case 'newtab':
      return kind === 'private' ? <PrivateNewTab /> : <NewTab host={host} />;
    case 'history':
      return <HistoryPage host={host} />;
    case 'collection':
      return <CollectionPage host={host} asked={asked} onAsked={onAsked} />;
    case 'notebook':
      return <NotebookPage host={host} asked={note} onAsked={onNote} />;
    case 'bookmarks':
      return <BookmarksPage host={host} />;
    case 'downloads':
      return <DownloadsPage host={host} />;
    case 'settings':
      return <SettingsPage host={host} />;
  }
}

function NewTab({ host }: { host: GlorenHost }) {
  const [frequent] = useData<readonly HistoryEntry[]>(
    host,
    useCallback(() => host.getFrequent(), [host]),
    [],
  );
  const [bookmarks] = useData<readonly Bookmark[]>(
    host,
    useCallback(() => host.getBookmarks(), [host]),
    [],
  );
  return (
    <div className="gl-newtab">
      <div className="gl-dawn" aria-hidden="true" />
      <div className="gl-newtab-content">
        {frequent.length > 0 && (
          <section aria-labelledby="gl-frequent">
            <h2 id="gl-frequent">Often visited</h2>
            <Tiles host={host} pages={frequent} />
          </section>
        )}
        {bookmarks.length > 0 && (
          <section aria-labelledby="gl-marked">
            <h2 id="gl-marked">Bookmarks</h2>
            <Tiles host={host} pages={bookmarks.slice(0, 12)} />
          </section>
        )}
        {frequent.length === 0 && bookmarks.length === 0 && (
          <p className="gl-quiet">
            Type an address or a search above. Pages you visit often will be here.
          </p>
        )}
      </div>
    </div>
  );
}

function Tiles({
  host,
  pages,
}: {
  host: GlorenHost;
  pages: readonly { url: string; title: string; icon: string | null }[];
}) {
  return (
    <ul className="gl-tiles">
      {pages.map(({ url, title, icon }) => (
        <li key={url}>
          <PageLink host={host} url={url} className="gl-tile">
            <SiteIcon icon={icon} />
            <span className="gl-tile-title">{title || addressParts(url).host}</span>
            <span className="gl-tile-host">{addressParts(url).host.replace(/^www\./, '')}</span>
          </PageLink>
        </li>
      ))}
    </ul>
  );
}

function PrivateNewTab() {
  return (
    <div className="gl-sheet">
      <h1>Private window</h1>
      <p>
        Gloren forgets the pages you visit here, and their cookies, once you close your last private
        window. Files you download stay.
      </p>
      <p>
        Sites, your employer and your internet provider can still see what you do. AI cannot: it is
        not available here.
      </p>
    </div>
  );
}

function HistoryPage({ host }: { host: GlorenHost }) {
  const [search, setSearch] = useState('');
  const [more, setMore] = useState<readonly HistoryEntry[]>([]);
  const load = useCallback(() => {
    setMore([]);
    return host.getHistory(search, null);
  }, [host, search]);
  const [first] = useData<readonly HistoryEntry[]>(host, load, []);
  const entries = [...first, ...more];
  const last = entries.at(-1);
  return (
    <div className="gl-sheet">
      <h1>History</h1>
      <input
        type="search"
        className="gl-input"
        aria-label="Search history"
        placeholder="Search history"
        value={search}
        onChange={({ currentTarget }) => setSearch(currentTarget.value)}
      />
      {entries.length === 0 && (
        <p className="gl-quiet">{search ? 'No page fits this.' : 'No pages yet.'}</p>
      )}
      {byDay(entries).map(([day, visited]) => (
        <section key={day}>
          <h2>{day}</h2>
          <ul className="gl-list">
            {visited.map(({ url, title, icon, visitedAt }) => (
              <li key={url} className="gl-row">
                <time className="gl-row-time">{timeOf(visitedAt)}</time>
                <SiteIcon icon={icon} />
                <PageLink host={host} url={url} className="gl-row-link">
                  <span>{title || addressParts(url).host}</span>
                  <span className="gl-row-host">{addressParts(url).host}</span>
                </PageLink>
                <button
                  type="button"
                  className="gl-text-button"
                  onClick={() => host.removeHistory(url)}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {last && entries.length % 100 === 0 && (
        <button
          type="button"
          className="gl-button"
          onClick={async () =>
            setMore([...more, ...(await host.getHistory(search, last.visitedAt))])
          }
        >
          Show older pages
        </button>
      )}
    </div>
  );
}

function BookmarksPage({ host }: { host: GlorenHost }) {
  const [bookmarks] = useData<readonly Bookmark[]>(
    host,
    useCallback(() => host.getBookmarks(), [host]),
    [],
  );
  return (
    <div className="gl-sheet">
      <h1>Bookmarks</h1>
      {bookmarks.length === 0 && (
        <p className="gl-quiet">
          Click the star in the address bar to remember a page. It is here then, and in your
          notebook with its text.
        </p>
      )}
      <ul className="gl-list">
        {bookmarks.map(({ note, url, title, icon }) => (
          <li key={url} className="gl-row">
            <SiteIcon icon={icon} />
            <PageLink host={host} url={url} className="gl-row-link">
              <span>{title}</span>
              <span className="gl-row-host">{addressParts(url).host}</span>
            </PageLink>
            <button
              type="button"
              className="gl-text-button"
              onClick={() => host.removeNote(note).catch(() => {})}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The downloads as they run, and what can be done with each. */
export function useDownloads(host: GlorenHost) {
  const [downloads, setDownloads] = useState<readonly Download[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    host.getDownloads().then(setDownloads, () => {});
    return host.onEvent((event) => event.kind === 'downloads' && setDownloads(event.downloads));
  }, [host]);
  const act = (id: string, action: DownloadAction) => {
    setFailure(null);
    host.actOnDownload(id, action).catch((error: Error) => setFailure(error.message));
  };
  return { downloads, failure, act };
}

function DownloadsPage({ host }: { host: GlorenHost }) {
  const { downloads, failure, act } = useDownloads(host);
  return (
    <div className="gl-sheet">
      <h1>Downloads</h1>
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      {downloads.length === 0 && (
        <p className="gl-quiet">Files go to the Downloads folder of this computer.</p>
      )}
      <ul className="gl-list">
        {downloads.map((download) => (
          <DownloadRow key={download.id} download={download} act={act} />
        ))}
      </ul>
    </div>
  );
}

export function DownloadRow({
  download: { id, name, origin, state, receivedBytes, totalBytes },
  act,
}: {
  download: Download;
  act: (id: string, action: DownloadAction) => void;
}) {
  const active = state === 'running' || state === 'paused';
  const words = {
    running: totalBytes
      ? `${sizeOf(receivedBytes)} of ${sizeOf(totalBytes)}`
      : sizeOf(receivedBytes),
    paused: `Paused at ${sizeOf(receivedBytes)}`,
    done: sizeOf(receivedBytes),
    failed: 'Failed',
    cancelled: 'Cancelled',
  }[state];
  const button = (label: string, action: DownloadAction) => (
    <button type="button" className="gl-text-button" onClick={() => act(id, action)}>
      {label}
    </button>
  );
  return (
    <li className="gl-row gl-download">
      <div className="gl-row-link">
        <span>{name}</span>
        <span className="gl-row-host">
          {words}
          {origin && `, from ${addressParts(origin).host}`}
        </span>
        {active && (
          <progress
            aria-label={`Download of ${name}`}
            {...(totalBytes ? { value: receivedBytes, max: totalBytes } : {})}
          />
        )}
      </div>
      {state === 'done' && button('Open', 'open')}
      {state === 'done' && button('Show in folder', 'show')}
      {state === 'running' && button('Pause', 'pause')}
      {state === 'paused' && button('Resume', 'resume')}
      {active ? button('Cancel', 'cancel') : button('Forget', 'forget')}
    </li>
  );
}

const CLEAR_LABELS: Readonly<Record<Clearable, string>> = {
  history: 'Pages you visited, their versions, your collection, and which pages Gloren checks',
  cookies: 'Cookies and what sites saved (signs you out)',
  cache: 'Files that make pages load faster',
  downloads: 'The list of downloads (the files stay)',
  permissions: 'What you decided about sites',
};

function SettingsPage({ host }: { host: GlorenHost }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    host.getSettings().then(setSettings, () => {});
    host.getAppInfo().then(setInfo, () => {});
  }, [host]);
  if (!settings) return null;
  const change = (changes: Partial<Settings>) =>
    host.changeSettings(changes).then(setSettings, () => {});
  return (
    <div className="gl-sheet">
      <h1>Settings</h1>
      <section>
        <h2>Browsing</h2>
        <label className="gl-setting">
          Search with
          <select
            className="gl-input"
            value={settings.searchEngine}
            onChange={({ currentTarget }) =>
              change({ searchEngine: currentTarget.value as SearchEngineId })
            }
          >
            {Object.entries(SEARCH_ENGINES).map(([id, { name }]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="gl-check">
          <input
            type="checkbox"
            checked={settings.restoreTabs}
            onChange={({ currentTarget }) => change({ restoreTabs: currentTarget.checked })}
          />
          Open the tabs of last time when Gloren starts
        </label>
      </section>
      <NotebookSettings host={host} />
      <VersionSettings host={host} settings={settings} change={change} />
      <section>
        <h2>AI</h2>
        <AiAccessChecks host={host} />
      </section>
      <SitesSection host={host} />
      <ClearSection host={host} />
      {info && (
        <section>
          <h2>About</h2>
          <dl className="gl-facts">
            <dt>Gloren</dt>
            <dd>{info.version}</dd>
            <dt>Chromium</dt>
            <dd>{info.chromium}</dd>
            <dt>What sites see</dt>
            <dd>{info.userAgent}</dd>
            <dt>Your profile</dt>
            <dd>{info.profileFolder}</dd>
          </dl>
        </section>
      )}
    </div>
  );
}

const RULES: Readonly<Record<SiteRule['rule'], string>> = {
  always: 'Its pages are kept anyway',
  never: 'Its pages are not kept',
  'signed-in': 'Gloren checks its pages with your sign-in',
  likes: 'What you like there goes into your notebook',
  'no-likes': 'What you like there does not go into your notebook',
};

function SitesSection({ host }: { host: GlorenHost }) {
  const [decisions] = useData(
    host,
    useCallback(() => host.getDecisions(), [host]),
    [],
  );
  const [rules] = useData(
    host,
    useCallback(() => host.getSiteRules(), [host]),
    [],
  );
  const row = (origin: string, says: string, action: string, onClick: () => unknown) => (
    <li key={`${origin} ${says}`} className="gl-row">
      <span className="gl-row-link">
        <span>{origin.replace(/^https:\/\//, '')}</span>
        <span className="gl-row-host gl-row-says">{says}</span>
      </span>
      <button type="button" className="gl-text-button" onClick={() => void onClick()}>
        {action}
      </button>
    </li>
  );
  return (
    <section>
      <h2>What you decided about sites</h2>
      {decisions.length + rules.length === 0 && (
        <p className="gl-quiet">Sites ask first. What you decide will be here.</p>
      )}
      <ul className="gl-list">
        {decisions.map(({ origin, permission, decision }) =>
          row(
            origin,
            `${decision === 'allow' ? 'May' : 'May not'} ${wishOf(permission)}`,
            'Ask again',
            () => host.forgetDecision(origin, permission),
          ),
        )}
        {rules.map(({ origin, rule }) =>
          row(origin, RULES[rule], 'Take back', () => host.forgetSiteRule(origin, rule)),
        )}
      </ul>
    </section>
  );
}

function ClearSection({ host }: { host: GlorenHost }) {
  const [chosen, setChosen] = useState<readonly Clearable[]>(['history', 'cache']);
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const toggle = (what: Clearable) => {
    setState('idle');
    setChosen(chosen.includes(what) ? chosen.filter((one) => one !== what) : [...chosen, what]);
  };
  return (
    <section>
      <h2>Delete browsing data</h2>
      {(Object.entries(CLEAR_LABELS) as [Clearable, string][]).map(([what, label]) => (
        <label key={what} className="gl-check">
          <input type="checkbox" checked={chosen.includes(what)} onChange={() => toggle(what)} />
          {label}
        </label>
      ))}
      <button
        type="button"
        className="gl-button"
        disabled={chosen.length === 0 || state === 'busy'}
        onClick={async () => {
          setState('busy');
          await host.clearData(chosen).then(
            () => setState('done'),
            () => setState('idle'),
          );
        }}
      >
        Delete
      </button>
      <output className="gl-quiet">{state === 'done' && 'Deleted.'}</output>
    </section>
  );
}

import type { AiHost } from '@bendyline/gezel-app-kit';
import {
  CONNECTION_NAMES,
  type Command,
  type Decision,
  ENTRY_KINDS,
  type GlorenHost,
  PERMISSION_NAMES,
  type PageInfo,
  type PageVersions,
  SITE_PERMISSIONS,
  type SitePermission,
  type TabState,
  type WindowState,
  addressParts,
} from '@bendyline/gloren';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Recommendations, useAdvice } from './advice.tsx';
import { Assistant, type ToolboxView } from './assistant.tsx';
import { EntryCard, useEntryPictures } from './entry-card.tsx';
import { Icon, IconButton, type IconName, SiteIcon } from './icons.tsx';
import { NotebookTrouble, PageNoteCard } from './note-parts.tsx';
import { useNotebook, usePageNote } from './page-note.tsx';
import { DownloadRow, useDownloads } from './pages.tsx';
import { dayOf, languageOf, readingTime, sizeOf, visitsOf } from './text.ts';
import { useData } from './use-data.ts';
import { usePageInfo } from './use-page-info.ts';
import { TextButton, Versions, usePageVersions } from './versions.tsx';

const TITLES: Readonly<Record<ToolboxView, string>> = {
  tools: 'Toolbox',
  chat: 'Chat',
  settings: 'AI',
};

/** Everything Gloren can do and knows, beside the page: AI, the page, its site, and the browser. */
export function Toolbox({
  host,
  ai,
  tab,
  kind,
  visible,
  onClose,
  onCollection,
  onNote,
  onAiSettings,
}: {
  host: GlorenHost;
  ai: AiHost;
  tab: TabState | null;
  kind: WindowState['kind'];
  visible: boolean;
  onClose: () => void;
  /** Open the collection with what fits a search. */
  onCollection: (search: string) => void;
  /** Open the notebook with a note. */
  onNote: (id: string) => void;
  /** Open the settings where all about AI is. */
  onAiSettings: () => void;
}) {
  const [view, setView] = useState<ToolboxView>('tools');
  const page = tab && !tab.internal && !tab.problem ? tab : null;
  const showsTools = view === 'tools';
  const info = usePageInfo(host, page, visible && showsTools);
  const versions = usePageVersions(host, page, visible && showsTools);
  const advice = useAdvice(host, page, visible && showsTools);
  // It opened the toolbox because there is something to say about them.
  useEffect(
    () => host.onEvent((event) => event.kind === 'advice' && event.open && setView('tools')),
    [host],
  );

  return (
    <>
      <header className="gl-side-head">
        {!showsTools && (
          <IconButton name="back" label="Back to the toolbox" onClick={() => setView('tools')} />
        )}
        <h2>{TITLES[view]}</h2>
        <IconButton name="close" label="Close toolbox" onClick={onClose} />
      </header>
      {/* A private window has no AI, and its app would refuse it. */}
      {kind === 'normal' && (
        <Assistant
          ai={ai}
          host={host}
          tab={tab}
          view={view}
          onView={setView}
          onSettings={onAiSettings}
        />
      )}
      <div className="gl-tools" hidden={!showsTools}>
        {page ? (
          <>
            {advice && (
              <Section title="Recommendations">
                <Recommendations host={host} advice={advice} onModels={() => setView('settings')} />
              </Section>
            )}
            <PageSection host={host} page={page} info={info} isPrivate={kind === 'private'} />
            {kind === 'normal' && (
              <NoteSection
                host={host}
                page={page}
                visible={visible && showsTools}
                onNote={onNote}
              />
            )}
            {versions?.entries && (
              <EntriesSection host={host} found={versions} onCollection={onCollection} />
            )}
            {versions && (
              <Section title="Versions">
                <Versions key={versions.address} host={host} found={versions} />
              </Section>
            )}
            <SiteSection host={host} page={page} info={info} />
          </>
        ) : (
          <p className="gl-quiet">Open a page, and what there is to know about it will be here.</p>
        )}
        <Downloads host={host} />
        <BrowserSection host={host} isPrivate={kind === 'private'} />
      </div>
    </>
  );
}

/** What the notebook has about this page. Nothing until the person liked or remembered it. */
function NoteSection({
  host,
  page,
  visible,
  onNote,
}: {
  host: GlorenHost;
  page: TabState;
  visible: boolean;
  onNote: (id: string) => void;
}) {
  const { folder, problem } = useNotebook(host);
  const found = usePageNote(host, page, visible);
  const note = found?.note;
  if (!note && !problem) return null;
  return (
    <Section title="In your notebook">
      {problem && <NotebookTrouble host={host} problem={problem} folder={folder} />}
      {note && (
        <PageNoteCard
          key={note.id}
          host={host}
          note={note}
          saving={found.saving}
          onlyLink={found.onlyLink}
        />
      )}
      {note && (
        <div className="gl-version-tools">
          <TextButton onClick={() => onNote(note.id)}>Open in the notebook</TextButton>
          <TextButton onClick={() => host.removeNote(note.id).catch(() => {})}>Remove</TextButton>
        </div>
      )}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="gl-tool-section" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Tool({
  icon,
  label,
  pressed,
  onClick,
}: {
  icon: IconName;
  label: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="gl-tool" aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} filled={pressed === true && icon === 'star'} />
      <span>{label}</span>
    </button>
  );
}

/** A fact and its name, or nothing where it is not known. */
function Fact({ name, value }: { name: string; value: string | null | undefined }) {
  return value ? (
    <>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </>
  ) : null;
}

function PageSection({
  host,
  page,
  info,
  isPrivate,
}: {
  host: GlorenHost;
  page: TabState;
  info: PageInfo | null;
  isPrivate: boolean;
}) {
  const run = (command: Command) => () => void host.run(command);
  const [forDevelopers] = useData(
    host,
    useCallback(() => host.getSettings().then(({ developerTools }) => developerTools), [host]),
    false,
  );
  return (
    <Section title="This page">
      <div className="gl-about-page">
        <SiteIcon icon={page.icon} />
        <p className="gl-about-title">{page.title}</p>
        {info?.description && <p className="gl-about-text">{info.description}</p>}
      </div>
      <dl className="gl-facts">
        <Fact name="Author" value={info?.author} />
        <Fact name="Published" value={info?.publishedAt ? dayOf(info.publishedAt) : null} />
        <Fact name="Reading" value={info?.words ? readingTime(info.words) : null} />
        <Fact name="Language" value={info?.language ? languageOf(info.language) : null} />
        <Fact name="Visits" value={info?.visits ? visitsOf(info.visits) : null} />
        <Fact name="Memory" value={info?.memoryBytes ? sizeOf(info.memoryBytes) : null} />
      </dl>
      <div className="gl-tool-grid">
        <div className="gl-tool gl-zoom-tool">
          <IconButton name="minus" label="Zoom out" onClick={run('zoom-out')} />
          <button type="button" title="Actual size" onClick={run('zoom-reset')}>
            Zoom: {Math.round(page.zoom * 100)}%
          </button>
          <IconButton name="plus" label="Zoom in" onClick={run('zoom-in')} />
        </div>
        <Tool icon="search" label="Find in page" onClick={run('find')} />
        {!isPrivate && (
          <Tool icon="star" label="Remember" pressed={page.remembered} onClick={run('remember')} />
        )}
        <Tool icon="copy" label="Copy address" onClick={run('copy-address')} />
        <Tool
          icon={page.muted ? 'muted' : 'sound'}
          label="Mute"
          pressed={page.muted}
          onClick={() => void host.setMuted(page.id, !page.muted)}
        />
        <Tool icon="print" label="Print" onClick={run('print')} />
        <Tool icon="save" label="Save page" onClick={run('save-page')} />
        <Tool icon="reload" label="Load afresh" onClick={run('reload-fresh')} />
        <Tool icon="expand" label="Full screen" onClick={run('full-screen')} />
        {forDevelopers && (
          <>
            <Tool icon="code" label="View source" onClick={run('view-source')} />
            <Tool icon="inspect" label="Developer tools" onClick={run('developer-tools')} />
          </>
        )}
      </div>
    </Section>
  );
}

/** The posts, jobs, links or results of this page. The collection has all of them. */
function EntriesSection({
  host,
  found: { address, entries },
  onCollection,
}: {
  host: GlorenHost;
  found: PageVersions;
  onCollection: (search: string) => void;
}) {
  const [pictures, togglePictures] = useEntryPictures(host);
  if (!entries) return null;
  const { kind, count, latest, lost } = entries;
  const { many } = ENTRY_KINDS[kind];
  return (
    <Section title={`Latest ${many}`}>
      {lost && (
        <p className="gl-quiet gl-entries-note">
          Gloren finds no {many} here any more. {addressParts(address).host} may have changed, so it
          compares the text.
        </p>
      )}
      <ul className="gl-latest" aria-label={`Latest ${many}`}>
        {latest.map((entry) => (
          <li key={entry.id}>
            <EntryCard host={host} entry={entry} picture={pictures ? 'narrow' : null} />
          </li>
        ))}
      </ul>
      <div className="gl-version-tools">
        <TextButton onClick={() => onCollection(`on:${address.replace(/^https:\/\//, '')}`)}>
          Show all {count.toLocaleString()}
        </TextButton>
        <TextButton onClick={togglePictures}>
          {pictures ? 'Show them as text' : 'Show them as on the page'}
        </TextButton>
      </div>
    </Section>
  );
}

function SiteSection({
  host,
  page,
  info,
}: {
  host: GlorenHost;
  page: TabState;
  info: PageInfo | null;
}) {
  const site = URL.canParse(page.url) ? new URL(page.url).host : page.url;
  const kept = info && [
    info.cookies === 1 ? '1 cookie' : `${info.cookies} cookies`,
    ...(info.storedBytes ? [`${sizeOf(info.storedBytes)} of data`] : []),
  ];
  const decided = new Map(
    info?.decisions.map(({ permission, decision }) => [permission, decision]),
  );
  return (
    <Section title="This site">
      <p className="gl-connection" data-security={page.security}>
        <Icon name={page.security === 'secure' ? 'secure' : 'insecure'} />
        <span>
          <strong>{site}</strong>
          {CONNECTION_NAMES[page.security]}
        </span>
      </p>
      <dl className="gl-facts">
        <Fact name="Keeps here" value={kept?.join(', ')} />
      </dl>
      <details className="gl-permissions">
        <summary>
          <Icon name="down" />
          What it may do
          <span className="gl-quiet">
            {decided.size === 0 ? 'Asks first' : `${decided.size} decided`}
          </span>
        </summary>
        {SITE_PERMISSIONS.map((permission) => (
          <PermissionRow
            key={permission}
            permission={permission}
            decision={decided.get(permission) ?? null}
            onDecide={(decision) => void host.decide(permission, decision)}
          />
        ))}
      </details>
      <div className="gl-tool-grid">
        <Tool icon="trash" label="Delete its data…" onClick={() => void host.clearSite()} />
      </div>
    </Section>
  );
}

function PermissionRow({
  permission,
  decision,
  onDecide,
}: {
  permission: SitePermission;
  decision: Decision | null;
  onDecide: (decision: Decision | null) => void;
}) {
  return (
    <label className="gl-permission">
      <span>{PERMISSION_NAMES[permission]}</span>
      <select
        className="gl-input"
        value={decision ?? 'ask'}
        onChange={({ currentTarget: { value } }) =>
          onDecide(value === 'allow' || value === 'block' ? value : null)
        }
      >
        <option value="ask">Ask</option>
        <option value="allow">Allow</option>
        <option value="block">Block</option>
      </select>
    </label>
  );
}

const SHOWN_DOWNLOADS = 3;

function Downloads({ host }: { host: GlorenHost }) {
  const { downloads, failure, act } = useDownloads(host);
  if (downloads.length === 0) return null;
  return (
    <Section title="Latest downloads">
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      <ul className="gl-list">
        {downloads.slice(0, SHOWN_DOWNLOADS).map((download) => (
          <DownloadRow key={download.id} download={download} act={act} />
        ))}
      </ul>
    </Section>
  );
}

function BrowserSection({ host, isPrivate }: { host: GlorenHost; isPrivate: boolean }) {
  const run = (command: Command) => () => void host.run(command);
  return (
    <Section title="Gloren">
      <div className="gl-tool-grid">
        {!isPrivate && <Tool icon="history" label="History" onClick={run('history')} />}
        {!isPrivate && <Tool icon="list" label="Collection" onClick={run('collection')} />}
        {!isPrivate && <Tool icon="notebook" label="Notebook" onClick={run('notebook')} />}
        {!isPrivate && <Tool icon="star" label="Bookmarks" onClick={run('bookmarks')} />}
        <Tool icon="download" label="Downloads" onClick={run('downloads')} />
        <Tool icon="reopen" label="Reopen tab" onClick={run('reopen-tab')} />
        <Tool icon="tab" label="New window" onClick={run('new-window')} />
        <Tool icon="private" label="Private window" onClick={run('new-private-window')} />
        {!isPrivate && <Tool icon="settings" label="Settings" onClick={run('settings')} />}
      </div>
    </Section>
  );
}

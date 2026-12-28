import type { AiHost } from '@bendyline/gezel-app-kit';
import {
  type AppInfo,
  type Clearable,
  type GlorenHost,
  SEARCH_ENGINES,
  type SearchEngineId,
  type Settings,
  type SiteRule,
  type WindowState,
} from '@bendyline/gloren';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { AiTab } from './ai-settings.tsx';
import { NotebookSettings } from './notebook.tsx';
import { PromptSettings } from './prompts.tsx';
import { wishOf } from './request-bar.tsx';
import { useData } from './use-data.ts';
import { VersionSettings } from './versions.tsx';

const TABS = {
  general: 'General',
  ai: 'AI',
  prompts: 'Prompts',
  notebook: 'Notebook',
  versions: 'Versions',
  privacy: 'Privacy',
} as const;
export type SettingsTab = keyof typeof TABS;

const CLEAR_LABELS: Readonly<Record<Clearable, string>> = {
  history:
    'Pages you visited, their versions, your collection with what AI set aside, and which pages Gloren checks',
  cookies: 'Cookies and what sites saved (signs you out)',
  cache: 'Files that make pages load faster',
  downloads: 'The list of downloads (the files stay)',
  permissions: 'What you decided about sites',
};

export function SettingsPage({
  host,
  ai,
  kind,
  tab,
  onTab,
}: {
  host: GlorenHost;
  ai: AiHost;
  kind: WindowState['kind'];
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    host.getSettings().then(setSettings, () => {});
  }, [host]);
  if (!settings) return null;
  const change = (changes: Partial<Settings>) =>
    host.changeSettings(changes).then(setSettings, () => {});
  // A private window has no AI, and nothing to decide about it.
  const tabs = (Object.keys(TABS) as SettingsTab[]).filter(
    (one) => kind === 'normal' || (one !== 'ai' && one !== 'prompts'),
  );
  const shown = tabs.includes(tab) ? tab : 'general';
  const contents: Readonly<Record<SettingsTab, () => ReactNode>> = {
    general: () => (
      <>
        <BrowsingSection settings={settings} change={change} />
        <AboutSection host={host} />
      </>
    ),
    ai: () => (
      <>
        <AiTab host={host} ai={ai} />
        <SitesSection host={host} onlyAi />
      </>
    ),
    prompts: () => <PromptSettings host={host} />,
    notebook: () => <NotebookSettings host={host} onAi={() => onTab('ai')} />,
    versions: () => <VersionSettings host={host} settings={settings} change={change} />,
    privacy: () => (
      <>
        <SitesSection host={host} />
        <ClearSection host={host} />
      </>
    ),
  };
  return (
    <div className="gl-sheet">
      <h1>Settings</h1>
      <Tabs tabs={tabs} shown={shown} onTab={onTab} />
      <div
        key={shown}
        id="gl-settings"
        className="gl-settings"
        role="tabpanel"
        aria-labelledby={`gl-settings-${shown}`}
      >
        {contents[shown]()}
      </div>
    </div>
  );
}

/** The arrow keys go from one to the next, and Tab goes on into what it shows. */
function Tabs({
  tabs,
  shown,
  onTab,
}: {
  tabs: readonly SettingsTab[];
  shown: SettingsTab;
  onTab: (tab: SettingsTab) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const at = tabs.indexOf(shown);
    const steps: Readonly<Record<string, SettingsTab | undefined>> = {
      ArrowLeft: tabs.at(at - 1),
      ArrowRight: tabs[(at + 1) % tabs.length],
      Home: tabs[0],
      End: tabs.at(-1),
    };
    const next = steps[event.key];
    if (!next) return;
    event.preventDefault();
    onTab(next);
    document.getElementById(`gl-settings-${next}`)?.focus();
  };
  return (
    <div className="gl-settings-tabs" role="tablist" aria-label="Settings" onKeyDown={onKeyDown}>
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={`gl-settings-${tab}`}
          aria-selected={tab === shown}
          aria-controls="gl-settings"
          tabIndex={tab === shown ? 0 : -1}
          onClick={() => onTab(tab)}
        >
          {TABS[tab]}
        </button>
      ))}
    </div>
  );
}

function BrowsingSection({
  settings,
  change,
}: {
  settings: Settings;
  change: (changes: Partial<Settings>) => void;
}) {
  return (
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
      <label className="gl-check">
        <input
          type="checkbox"
          checked={settings.developerTools}
          onChange={({ currentTarget }) => change({ developerTools: currentTarget.checked })}
        />
        Show advanced and developer tools in the toolbox
      </label>
    </section>
  );
}

function AboutSection({ host }: { host: GlorenHost }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    host.getAppInfo().then(setInfo, () => {});
  }, [host]);
  if (!info) return null;
  return (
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
  );
}

const RULES: Readonly<Record<SiteRule['rule'], string>> = {
  always: 'Its pages are kept anyway',
  never: 'Its pages are not kept',
  'signed-in': 'Gloren checks its pages with your sign-in',
  likes: 'What you like there goes into your notebook',
  'no-likes': 'What you like there does not go into your notebook',
  advice: 'AI recommends what to do with its posts as you scroll',
  'advice-cloud':
    'Its posts may go to models that do not run on this computer, to recommend something',
};

const AI_RULES: readonly SiteRule['rule'][] = ['advice', 'advice-cloud'];

/** All that the person decided about sites, or only what is about AI. */
function SitesSection({ host, onlyAi = false }: { host: GlorenHost; onlyAi?: boolean }) {
  const [allDecisions] = useData(
    host,
    useCallback(() => host.getDecisions(), [host]),
    [],
  );
  const [allRules] = useData(
    host,
    useCallback(() => host.getSiteRules(), [host]),
    [],
  );
  const decisions = onlyAi ? [] : allDecisions;
  const rules = onlyAi ? allRules.filter(({ rule }) => AI_RULES.includes(rule)) : allRules;
  if (onlyAi && rules.length === 0) return null;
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
      <h2>{onlyAi ? 'What AI may do on sites' : 'What you decided about sites'}</h2>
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

import {
  CHECK_EVERY,
  type CheckEvery,
  type CheckProblem,
  type GlorenHost,
  type PageVersion,
  type PageVersions,
  type PageWatch,
  type Settings,
  type TabState,
  type VersionChanges,
  type VersionsSize,
  addressParts,
  changedOf,
} from '@bendyline/gloren';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { EntryCard, useEntryPictures } from './entry-card.tsx';
import { Icon } from './icons.tsx';
import { countOf, sizeOf, whenOf } from './text.ts';
import { useData } from './use-data.ts';

const SHOWN_VERSIONS = 5;

const EVERY: Readonly<Record<CheckEvery, string>> = {
  1: 'Every hour',
  6: 'Every 6 hours',
  24: 'Every day',
  168: 'Every week',
};

const PROBLEMS: Readonly<Record<CheckProblem, string>> = {
  unreachable: 'The site did not answer.',
  'not-found': 'The page is not there any more.',
  refused: 'The site refused to show it.',
  'sign-in': 'It asks to sign in, and Gloren checks it without your sign-in.',
  moved: 'Its address leads to another site now.',
  empty: 'Most of its text was missing.',
};

const SEEN_BY: Readonly<Record<PageVersion['source'], string>> = {
  visit: 'Seen by you.',
  check: 'Seen by Gloren, without your sign-in.',
  'signed-in-check': 'Seen by Gloren, with your sign-in.',
};

const CHANGES = [
  { list: 'added', change: 'new' },
  { list: 'removed', change: 'gone' },
  { list: 'changed', change: 'changed' },
] as const;

/** What there is of the page in front, read again as it loads and as something changes. */
export function usePageVersions(
  host: GlorenHost,
  page: TabState | null,
  visible: boolean,
): PageVersions | null {
  const [found, setFound] = useState<{ url: string; versions: PageVersions | null } | null>(null);
  const id = page?.id;
  const url = page?.url;
  const step = page?.load;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab may have the same address.
  useEffect(() => {
    if (!visible || !url || step === 'waiting') return;
    let current = true;
    const read = () => {
      host.getPageVersions().then(
        (versions) => current && setFound({ url, versions }),
        () => {},
      );
    };
    read();
    const unsubscribe = host.onEvent(({ kind }) => kind === 'data' && read());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [host, visible, id, url, step]);
  // What was read may be about the page before.
  return found?.url === url ? (found?.versions ?? null) : null;
}

/** The versions of the page in front, and whether Gloren looks at it by itself. */
export function Versions({ host, found }: { host: GlorenHost; found: PageVersions }) {
  const [all, setAll] = useState(false);
  const [pictures] = useEntryPictures(host);
  const { address, keeping, versions, watch } = found;
  const { host: site } = addressParts(address);
  const shown = all ? versions : versions.slice(0, SHOWN_VERSIONS);
  return (
    <>
      <KeepingNote host={host} found={found} site={site} />
      {versions.length > 0 && (
        <div>
          {shown.map((version) => (
            <VersionRow key={version.id} host={host} version={version} pictures={pictures} />
          ))}
          {versions.length > shown.length && (
            <button type="button" className="gl-text-button" onClick={() => setAll(true)}>
              Show all {versions.length}
            </button>
          )}
        </div>
      )}
      <WatchTool host={host} address={address} watch={watch} />
      {(versions.length > 0 || keeping === 'yes') && (
        <div className="gl-version-tools">
          {versions.length > 0 && (
            <TextButton onClick={() => host.forgetVersions()}>Delete versions…</TextButton>
          )}
          {keeping === 'yes' && (
            <TextButton onClick={() => host.setKeepRule('never')}>Do not keep this site</TextButton>
          )}
        </div>
      )}
    </>
  );
}

export function TextButton({ onClick, children }: { onClick: () => unknown; children: ReactNode }) {
  return (
    <button type="button" className="gl-text-button" onClick={() => void onClick()}>
      {children}
    </button>
  );
}

function KeepingNote({
  host,
  found: { keeping, versions },
  site,
}: {
  host: GlorenHost;
  found: PageVersions;
  site: string;
}) {
  const note = (text: string, action?: ReactNode) => (
    <div className="gl-version-note">
      <p className="gl-quiet">{text}</p>
      {action}
    </div>
  );
  switch (keeping) {
    case 'yes':
      return versions.length === 0 ? note('Gloren keeps the first version in a moment.') : null;
    case 'off':
      return note(
        'Gloren can keep a version of each page you visit, on this computer, and show you what changed.',
        <button
          type="button"
          className="gl-button"
          onClick={() => void host.changeSettings({ keepVersions: true })}
        >
          Keep versions
        </button>,
      );
    case 'never':
      return note(
        `You chose not to keep pages of ${site}.`,
        <TextButton onClick={() => host.setKeepRule(null)}>Keep them again</TextButton>,
      );
    case 'site-asks':
      return note(
        `${site} asks browsers not to store its pages, as banks and mail do.`,
        <TextButton onClick={() => host.setKeepRule('always')}>Keep them anyway</TextButton>,
      );
    case 'secret':
      return note('This page asks for a password or a card, so Gloren does not keep it.');
    case 'nothing':
      return note('There is no text here to keep.');
  }
}

function VersionRow({
  host,
  version,
  pictures,
}: {
  host: GlorenHost;
  version: PageVersion;
  pictures: boolean;
}) {
  const { id, at, changed, source, hasCopy } = version;
  const [changes, setChanges] = useState<VersionChanges | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const show = () => {
    if (!changes) host.getVersionChanges(id).then(setChanges, () => {});
  };
  return (
    <details className="gl-permissions gl-version" onToggle={show}>
      <summary>
        <Icon name="down" />
        <span>{whenOf(at)}</span>
        <span className="gl-quiet">
          {changed ? changedOf(changed) : source === 'visit' ? 'First version' : 'First check'}
        </span>
      </summary>
      {changes && changed && (
        <ul className="gl-changes" aria-label="What changed">
          {CHANGES.flatMap(({ list, change }) =>
            // Two jobs can have the same name.
            changes[list].map(({ text, entry, fields }, index) => (
              <li key={`${change} ${index} ${text}`} data-change={change}>
                {entry ? (
                  <EntryCard
                    host={host}
                    entry={entry}
                    picture={pictures ? 'narrow' : null}
                    version={id}
                    changes={fields}
                  />
                ) : (
                  text
                )}
              </li>
            )),
          )}
        </ul>
      )}
      <p className="gl-quiet">
        {SEEN_BY[source]}
        {!hasCopy && ' Only its text is left.'}
      </p>
      {hasCopy && (
        <TextButton
          onClick={() => host.openVersion(id).catch((error: Error) => setFailure(error.message))}
        >
          Open this version
        </TextButton>
      )}
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
    </details>
  );
}

function WatchTool({
  host,
  address,
  watch,
}: {
  host: GlorenHost;
  address: string;
  watch: PageWatch | null;
}) {
  return (
    <div>
      <label className="gl-permission">
        <span>Check this page for me</span>
        <select
          className="gl-input"
          value={watch?.every ?? 'never'}
          onChange={({ currentTarget: { value } }) => {
            const every = CHECK_EVERY.find((hours) => String(hours) === value);
            void host.watchPage(every ? { every, notify: watch?.notify ?? true } : null);
          }}
        >
          <option value="never">Never</option>
          {CHECK_EVERY.map((hours) => (
            <option key={hours} value={hours}>
              {EVERY[hours]}
            </option>
          ))}
        </select>
      </label>
      {watch && (
        <>
          <label className="gl-check gl-version-check">
            <input
              type="checkbox"
              checked={watch.notify}
              onChange={({ currentTarget }) =>
                void host.watchPage({ every: watch.every, notify: currentTarget.checked })
              }
            />
            Tell me when it changes
          </label>
          <p className="gl-quiet gl-version-state">{stateOf(watch)}</p>
          <div className="gl-version-tools">
            <TextButton onClick={() => host.checkPage(address)}>Check now</TextButton>
            <TextButton onClick={() => host.setSignedInChecks(!watch.signedIn)}>
              {watch.signedIn ? 'Stop using my sign-in' : 'Use my sign-in…'}
            </TextButton>
          </div>
        </>
      )}
    </div>
  );
}

/** For the middle of a sentence. The names of months keep their capital. */
const whenInText = (at: number): string =>
  whenOf(at).replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase());

export function stateOf(watch: PageWatch): string {
  const { checking, checkedAt, changedAt, problem, signedIn } = watch;
  if (checking) return signedIn ? 'Checking with your sign-in…' : 'Checking…';
  if (checkedAt === null) return 'Not checked yet.';
  const when = `Checked ${whenInText(checkedAt)}${signedIn ? ', with your sign-in' : ''}.`;
  if (problem === 'sign-in' && signedIn) return `${when} The site asks you to sign in again.`;
  if (problem) return `${when} ${PROBLEMS[problem]}`;
  return `${when} ${changedAt === null ? 'No change so far.' : `Changed ${whenInText(changedAt)}.`}`;
}

const NOTHING: VersionsSize = { pages: 0, versions: 0, entries: 0, bytes: 0 };
const COUNTS = [5, 10, 25, 50, 100, 250, 1000];
const DISK = [1, 2, 5, 10, 25, 50, 100, 250];

/** What the settings say about versions, and all pages that Gloren checks. */
export function VersionSettings({
  host,
  settings,
  change,
}: {
  host: GlorenHost;
  settings: Settings;
  change: (changes: Partial<Settings>) => void;
}) {
  const [size] = useData(
    host,
    useCallback(() => host.getVersionsSize(), [host]),
    NOTHING,
  );
  const [watches] = useData<readonly PageWatch[]>(
    host,
    useCallback(() => host.getWatches(), [host]),
    [],
  );
  const number = (
    label: string,
    name: 'versionsPerPage' | 'versionsDisk',
    choices: readonly number[],
    text: (value: number) => string,
  ) => (
    <label className="gl-setting">
      {label}
      <select
        className="gl-input"
        value={settings[name]}
        onChange={({ currentTarget }) => change({ [name]: Number(currentTarget.value) })}
      >
        {[...new Set([...choices, settings[name]])]
          .sort((a, b) => a - b)
          .map((value) => (
            <option key={value} value={value}>
              {text(value)}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <section>
      <h2>Versions of pages</h2>
      <label className="gl-check">
        <input
          type="checkbox"
          checked={settings.keepVersions}
          onChange={({ currentTarget }) => change({ keepVersions: currentTarget.checked })}
        />
        Keep a version of each page you visit, when it changed
      </label>
      <p className="gl-quiet">
        They stay on this computer. Gloren leaves out private windows, pages that ask for a password
        or a card, and sites that ask browsers not to store their pages.
      </p>
      {number('For each page, keep the latest', 'versionsPerPage', COUNTS, String)}
      {number('For all together, use at most', 'versionsDisk', DISK, (value) => `${value} GB`)}
      <p className="gl-quiet">
        {size.versions === 0
          ? 'Nothing is kept yet.'
          : `${countOf(size.versions, 'version')} of ${countOf(size.pages, 'page')}${size.entries > 0 ? `, and ${size.entries.toLocaleString()} posts, jobs and links` : ''}: ${sizeOf(size.bytes)} in all. When there is no more room, the oldest versions keep only their text.`}
      </p>
      <button
        type="button"
        className="gl-button"
        onClick={() => void host.showVersionsFolder().catch(() => {})}
      >
        Show the folder
      </button>
      {watches.length > 0 && (
        <>
          <h3 className="gl-subhead">Pages that Gloren checks</h3>
          <ul className="gl-list">
            {watches.map((watch) => (
              <li key={watch.address} className="gl-row">
                <button
                  type="button"
                  className="gl-row-link"
                  title={watch.address}
                  onClick={() => void host.go(watch.address, 'new-tab')}
                >
                  <span>{watch.title || addressParts(watch.address).host}</span>
                  <span className="gl-row-host gl-row-says">
                    {EVERY[watch.every]}. {stateOf(watch)}
                  </span>
                </button>
                <TextButton onClick={() => host.stopWatching(watch.address)}>Stop</TextButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

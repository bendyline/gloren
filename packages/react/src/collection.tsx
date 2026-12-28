import {
  type Account,
  ENTRY_KINDS,
  ENTRY_KIND_NAMES,
  type EntryKind,
  type GlorenHost,
  type KeptEntry,
} from '@bendyline/gloren';
import { useCallback, useEffect, useState } from 'react';
import { SetAsideList } from './advice.tsx';
import { EntryCard, useEntryPictures } from './entry-card.tsx';
import { byDay, capital, timeOf } from './text.ts';
import { useData } from './use-data.ts';

const AT_ONCE = 100;

/** Every post, job, link and so on that Gloren found on the pages it keeps, the latest finds first. */
export function CollectionPage({
  host,
  asked,
  onAsked,
}: {
  host: GlorenHost;
  /** What to look for at first. */
  asked: string;
  /** It counts once, and not for whoever opens this page the next time. */
  onAsked: () => void;
}) {
  const [search, setSearch] = useState(asked);
  const [pictures, togglePictures] = useEntryPictures(host);
  useEffect(onAsked, []);
  const [kind, setKind] = useState<EntryKind | null>(null);
  const [more, setMore] = useState<readonly KeptEntry[]>([]);
  const load = useCallback(() => {
    setMore([]);
    return host.getEntries({ search, kind, before: null });
  }, [host, search, kind]);
  const [first] = useData<readonly KeptEntry[]>(host, load, []);
  const entries = [...first, ...more];
  const last = entries.at(-1);
  const days = byDay(entries.map((entry) => ({ entry, visitedAt: entry.firstSeenAt })));
  return (
    <div className="gl-sheet">
      <h1>Collection</h1>
      <p className="gl-quiet">
        Posts, jobs, links, search results and the answers of search engines, from the pages you
        keep versions of, by when Gloren first saw them. It knows where they are on a few sites so
        far.
      </p>
      <SetAsideList host={host} />
      <div className="gl-filter">
        <input
          type="search"
          className="gl-input"
          aria-label="Search the collection"
          placeholder="Search, by:name for an author, to:name for replies, on:x.com/name for a page"
          value={search}
          onChange={({ currentTarget }) => setSearch(currentTarget.value)}
        />
        <select
          className="gl-input"
          aria-label="Kind"
          value={kind ?? ''}
          onChange={({ currentTarget: { value } }) =>
            setKind(ENTRY_KIND_NAMES.find((name) => name === value) ?? null)
          }
        >
          <option value="">Everything</option>
          {ENTRY_KIND_NAMES.map((name) => (
            <option key={name} value={name}>
              {capital(ENTRY_KINDS[name].many)}
            </option>
          ))}
        </select>
      </div>
      <Accounts host={host} onSearch={setSearch} />
      <label className="gl-check">
        <input type="checkbox" checked={pictures} onChange={togglePictures} />
        Show them as they looked on their page
      </label>
      {entries.length === 0 && (
        <p className="gl-quiet">{search || kind ? 'Nothing fits this.' : 'Nothing yet.'}</p>
      )}
      {days.map(([day, found]) => (
        <section key={day}>
          <h2>{day}</h2>
          <ul className="gl-list">
            {found.map(({ entry }) => (
              <li key={entry.id} className="gl-row gl-entry">
                <time className="gl-row-time">{timeOf(entry.firstSeenAt)}</time>
                <EntryCard
                  host={host}
                  entry={entry}
                  picture={pictures ? 'wide' : null}
                  onSearch={setSearch}
                />
                <button
                  type="button"
                  className="gl-text-button"
                  onClick={() => void host.forgetEntry(entry.id)}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {last && entries.length % AT_ONCE === 0 && (
        <button
          type="button"
          className="gl-button"
          onClick={async () =>
            setMore([...more, ...(await host.getEntries({ search, kind, before: last.id }))])
          }
        >
          Show older finds
        </button>
      )}
    </div>
  );
}

/** Who the person is on the sites they use, and what is theirs there. */
function Accounts({ host, onSearch }: { host: GlorenHost; onSearch: (search: string) => void }) {
  const [accounts] = useData<readonly Account[]>(
    host,
    useCallback(() => host.getAccounts(), [host]),
    [],
  );
  if (accounts.length === 0) return null;
  return (
    <div className="gl-accounts">
      <button type="button" className="gl-text-button" onClick={() => onSearch('by:me')}>
        What you wrote
      </button>
      <button type="button" className="gl-text-button" onClick={() => onSearch('to:me')}>
        Replies to you
      </button>
      {accounts.map(({ site, name }) => (
        <span key={`${site} ${name}`}>
          You are {name} on {site}
          <button
            type="button"
            className="gl-text-button"
            aria-label={`Forget that you are ${name} on ${site}`}
            onClick={() => void host.forgetAccount(site, name)}
          >
            Forget
          </button>
        </span>
      ))}
    </div>
  );
}

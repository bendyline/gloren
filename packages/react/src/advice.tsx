import {
  ADVICE_GOALS,
  type AdviceAct,
  type AdviceCard,
  type AdviceGoal,
  type AdviceNote,
  type AdviceState,
  type CardPress,
  type GlorenHost,
  type SetAside,
  type Settings,
  type TabState,
  postWords,
} from '@bendyline/gloren';
import { useCallback, useEffect, useState } from 'react';
import { Icon, type IconName } from './icons.tsx';
import { PageLink } from './page-link.tsx';
import { dayOf, languageOf } from './text.ts';
import { useData } from './use-data.ts';
import { TextButton } from './versions.tsx';

const ACTS: Readonly<Record<AdviceAct, { readonly name: string; readonly done: string }>> = {
  like: { name: 'Like', done: 'Liked' },
  repost: { name: 'Repost', done: 'Reposted' },
  reply: { name: 'Reply', done: 'Replied' },
};

/** What to do, as the site calls it. */
const actOf = ({ like }: AdviceCard, act: AdviceAct) =>
  act === 'like' && like ? like : { ...ACTS[act], icon: act };

export function adviceIcon(card: AdviceCard): IconName {
  if (card.kind === 'own') return 'pen';
  const [first] = card.acts;
  return first ? actOf(card, first.act).icon : 'dawn';
}

export function adviceName(card: AdviceCard): string {
  if (card.kind === 'own') return 'An idea for a post';
  if (card.kind === 'ask') return 'May AI set posts aside?';
  return card.acts.map(({ act }) => actOf(card, act).name).join(', ');
}

/** What to do. What the person did already has a check mark. */
export function AdviceHeading({ card }: { card: AdviceCard }) {
  if (card.kind !== 'post') {
    return (
      <strong>
        <Icon name={adviceIcon(card)} />
        {adviceName(card)}
      </strong>
    );
  }
  return card.acts.map(({ act, done }) => {
    const { icon, ...says } = actOf(card, act);
    return (
      <strong key={act} data-done={done || undefined}>
        <Icon name={done ? 'check' : icon} />
        {done ? says.done : says.name}
      </strong>
    );
  });
}

/** Why, and the next step that is Gloren's to help with. The same beside a post and in the toolbox. */
export function AdviceBody({
  card,
  press,
}: {
  card: AdviceCard;
  press: (press: CardPress) => unknown;
}) {
  const { kind, reason, note, draft, sends } = card;
  if (kind === 'ask') {
    return (
      <>
        <p>
          It would keep {card.author ? `a post by ${card.author}` : 'a post'} for you: “{reason}”
        </p>
        <p className="gl-quiet">
          Such posts go into a list in your collection, apart from your notebook. You can change
          this in the settings.
        </p>
        <div className="gl-advice-buttons">
          <button type="button" className="gl-button" onClick={() => press({ do: 'allow' })}>
            Allow
          </button>
          <button type="button" className="gl-button" onClick={() => press({ do: 'refuse' })}>
            Do not allow
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <p>{reason}</p>
      {note && (
        <TextButton onClick={() => press({ do: 'note', id: note.id })}>
          From your note “{note.title}”
        </TextButton>
      )}
      {sends && !draft && <DraftButtons card={card} press={press} />}
      {draft?.state === 'writing' && <output className="gl-quiet">Writing a draft…</output>}
      {draft?.state === 'failed' && (
        <>
          <p className="gl-failure" role="alert">
            {draft.problem}
          </p>
          <DraftButtons card={card} press={press} />
        </>
      )}
      {draft?.state === 'ready' && (
        <Draft card={card} first={draft.text} from={draft.from} press={press} />
      )}
    </>
  );
}

/** Others will read a reply. So a note only goes into one if the person says so, here or for its folder. */
function DraftButtons({
  card: { kind, note, noteInDrafts },
  press,
  first = kind === 'own' ? 'Draft it' : 'Draft a reply',
}: {
  card: AdviceCard;
  press: (press: CardPress) => unknown;
  first?: string;
}) {
  return (
    <div className="gl-advice-next">
      <TextButton onClick={() => press({ do: 'draft' })}>{first}</TextButton>
      {note && !noteInDrafts && (
        <TextButton onClick={() => press({ do: 'draft-with-note' })}>
          {first} with your note
        </TextButton>
      )}
    </div>
  );
}

function Draft({
  card,
  first,
  from,
  press,
}: {
  card: AdviceCard;
  first: string;
  /** The notes that went into it. */
  from: readonly AdviceNote[];
  press: (press: CardPress) => unknown;
}) {
  const { kind, site, sends, longest } = card;
  // What the person writes is here. The app is told, but never writes over it.
  const [text, setText] = useState(first);
  const [copied, setCopied] = useState(false);
  const left = longest === null ? null : longest - [...text].length;
  const canSend = text.trim() !== '';
  return (
    <div className="gl-advice-draft">
      <textarea
        className="gl-input"
        aria-label={kind === 'own' ? 'Draft of your post' : 'Draft of your reply'}
        value={text}
        onChange={({ currentTarget: { value } }) => {
          setText(value);
          setCopied(false);
          void press({ do: 'write', text: value });
        }}
      />
      <div className="gl-advice-buttons">
        <button
          type="button"
          className="gl-button"
          disabled={!canSend}
          onClick={() => {
            if (sends === 'open') return void press({ do: 'send', text });
            void press({ do: 'copy', text });
            setCopied(true);
          }}
        >
          {sends === 'open' ? `Open on ${site}` : copied ? 'Copied' : 'Copy'}
        </button>
        {left !== null && left < 40 && (
          <span className={left < 0 ? 'gl-failure' : 'gl-quiet'}>
            {left < 0 ? `${-left} too many` : `${left} left`}
          </span>
        )}
      </div>
      {from.length > 0 && (
        <p className="gl-quiet gl-advice-from">
          Written with your notes:{' '}
          {from.map(({ id, title }) => (
            <TextButton key={id} onClick={() => press({ do: 'note', id })}>
              {title}
            </TextButton>
          ))}
        </p>
      )}
      <DraftButtons card={card} press={press} first="Another draft" />
    </div>
  );
}

/** What there is for the page in front. Null where there is nothing to recommend for. */
export function useAdvice(
  host: GlorenHost,
  page: TabState | null,
  visible: boolean,
): AdviceState | null {
  const [advice, setAdvice] = useState<AdviceState | null>(null);
  const id = page?.id;
  const has = visible && page?.advice != null;
  const url = page?.url;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab has another list.
  useEffect(() => {
    if (!has) return setAdvice(null);
    let turn = 0;
    const read = () => {
      turn += 1;
      const mine = turn;
      host.getAdvice().then(
        (found) => mine === turn && setAdvice(found),
        () => {},
      );
    };
    read();
    const unsubscribe = host.onEvent(
      ({ kind }) => (kind === 'advice' || kind === 'data') && read(),
    );
    return () => {
      turn = -1;
      unsubscribe();
    };
  }, [host, has, id, url]);
  return advice;
}

/** The same as the cards over the page, for the keyboard and for narrow windows, and what decides about it. */
export function Recommendations({
  host,
  advice,
  onModels,
}: {
  host: GlorenHost;
  advice: AdviceState;
  /** Show the models there are. */
  onModels: () => void;
}) {
  const { site, reading, cards, hidden, follows, model, knows } = advice;
  return (
    <>
      {!model && (
        <p className="gl-quiet">
          AI reads the posts in front of you, and says which are worth your time.
        </p>
      )}
      {model && !model.local && (
        <p className="gl-cloud" role="note">
          {model.label} does not run on this computer. The posts it reads are sent to the company
          that runs it.
        </p>
      )}
      <AdviceNews advice={advice} onModels={onModels} />
      {cards.length > 0 && (
        <ul className="gl-advice-list" aria-label="Recommendations">
          {cards.map((card) => (
            <li key={card.id} className="gl-advice-item">
              <header>
                <AdviceHeading card={card} />
                {card.kind === 'post' && (
                  // It fills the whole item, below the other buttons.
                  <button
                    type="button"
                    className="gl-advice-find"
                    aria-label={`Show the post${card.author ? ` by ${card.author}` : ''}`}
                    title="Show the post on the page"
                    onClick={() => host.pressAdvice(card.id, { do: 'find' })}
                  >
                    {card.author ?? 'Show the post'}
                  </button>
                )}
              </header>
              {card.gone && (
                <output className="gl-quiet">
                  This post is not on the page any more.{' '}
                  {card.url && (
                    <PageLink host={host} url={card.url} className="gl-text-button">
                      Open it
                    </PageLink>
                  )}
                </output>
              )}
              <AdviceBody card={card} press={(press) => host.pressAdvice(card.id, press)} />
              {card.kind !== 'ask' && (
                <TextButton onClick={() => host.pressAdvice(card.id, { do: 'dismiss' })}>
                  Dismiss
                </TextButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="gl-version-tools">
        <TextButton onClick={() => host.run('recommend')}>
          {reading ? 'Stop' : 'Read the posts in view'}
        </TextButton>
        {(cards.length > 0 || hidden) && (
          <TextButton onClick={() => host.showAdvice(hidden)}>
            {hidden ? 'Show the cards on the page' : 'Hide the cards on the page'}
          </TextButton>
        )}
      </div>
      <label className="gl-check">
        <input
          type="checkbox"
          checked={follows}
          onChange={({ currentTarget }) => void host.followAdvice(currentTarget.checked)}
        />
        Recommend as I scroll on {site}
      </label>
      <Goal host={host} />
      {model && !knows && (
        <p className="gl-quiet">
          It knows only the posts and your goal. With your notebook and what you browsed, it could
          find where you have something to add.{' '}
          <TextButton onClick={() => allowAll(host, model.local)}>Allow that…</TextButton>
        </p>
      )}
    </>
  );
}

/** The app asks about each, and a model elsewhere needs both. */
async function allowAll(host: GlorenHost, isLocal: boolean): Promise<void> {
  const { browsed } = await host.allowAi('browsed', true);
  if (browsed && !isLocal) await host.allowAi('cloud', true);
}

/** What goes on, or why there is nothing. */
function AdviceNews({
  advice: { site, reading, problem, cards, elsewhere, read, foreign, model },
  onModels,
}: {
  advice: AdviceState;
  onModels: () => void;
}) {
  if (reading) return <output className="gl-quiet">Reading the posts…</output>;
  switch (problem?.kind) {
    case 'no-model':
      return (
        <p role="alert">
          This needs a model. <TextButton onClick={onModels}>Choose one</TextButton>
        </p>
      );
    case 'cloud':
      return (
        <p role="alert">
          Nothing from {site} goes to {model?.label ?? 'this model'} until you allow it. Read the
          posts, and Gloren asks you.
        </p>
      );
    case 'unknown':
      return (
        <p role="alert">
          Gloren does not know yet where you have something to add. Say in the settings what you
          stand for, or choose another goal.
        </p>
      );
    case 'limit':
      return (
        <p role="alert">
          {model?.label ?? 'The model'} got 100 posts from {site} within an hour, so Gloren stopped.
          Read the posts in view to go on.
        </p>
      );
    case 'failed':
      return (
        <p className="gl-failure" role="alert">
          {problem.says}
        </p>
      );
    case 'nothing':
      return (
        <output>
          There are no new posts{foreign > 0 && ' in your language'} in view. Scroll on, and try it
          again.
        </output>
      );
    default:
      if (elsewhere > 0 && cards.length === 0) {
        return (
          <output>
            The posts with a recommendation are not in this list any more. Their cards come back
            with them.
          </output>
        );
      }
      if (cards.length > 0 || read + foreign === 0) return null;
      return (
        <output>
          {read > 0 &&
            `${read === 1 ? 'One post read.' : `${read} posts read.`} Nothing for you to add here. `}
          {foreign > 0 &&
            `${foreign === 1 ? 'One post in another language' : `${foreign} posts in other languages`} left out.`}
        </output>
      );
  }
}

const GOALS: Readonly<Record<AdviceGoal, string>> = {
  standing: 'what builds my standing',
  contribute: 'only where I can add something',
};

export const useSettings = (host: GlorenHost): Settings | null =>
  useData<Settings | null>(
    host,
    useCallback(() => host.getSettings(), [host]),
    null,
  )[0];

export function Goal({ host }: { host: GlorenHost }) {
  const settings = useSettings(host);
  if (!settings) return null;
  return (
    <label className="gl-setting">
      Recommend
      <select
        className="gl-input"
        value={settings.adviceGoal}
        onChange={({ currentTarget: { value } }) => {
          const adviceGoal = ADVICE_GOALS.find((goal) => goal === value);
          if (adviceGoal) void host.changeSettings({ adviceGoal });
        }}
      >
        {ADVICE_GOALS.map((goal) => (
          <option key={goal} value={goal}>
            {GOALS[goal]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AdviceSettings({ host }: { host: GlorenHost }) {
  const settings = useSettings(host);
  if (!settings) return null;
  return (
    <section className="gl-advice-settings">
      <h2>Recommendations</h2>
      <p className="gl-quiet">
        On sites whose posts Gloren can read, such as x.com, linkedin.com and reddit.com, AI can say
        which ones to like, to repost or to answer, and why. You press the buttons of the site, and
        you send each reply. A draft may use what you write here, and a note of yours only if you
        choose that.
      </p>
      <Goal host={host} />
      <Focus key={settings.adviceFocus} host={host} focus={settings.adviceFocus} />
      <label className="gl-check">
        <input
          type="checkbox"
          checked={settings.adviceSaves === true}
          onChange={({ currentTarget }) =>
            void host.changeSettings({ adviceSaves: currentTarget.checked })
          }
        />
        AI may set posts aside for later, in a list of its own in your collection
      </label>
      <OwnLanguages host={host} checked={settings.adviceOwnLanguages} />
    </section>
  );
}

/** Which languages are the person's is up to their system, as for the sites that they visit. */
function OwnLanguages({ host, checked }: { host: GlorenHost; checked: boolean }) {
  const [languages, setLanguages] = useState<readonly string[]>([]);
  useEffect(() => {
    host.getAppInfo().then(
      (info) => setLanguages(info.languages),
      () => {},
    );
  }, [host]);
  if (languages.length === 0) return null;
  const names = new Intl.ListFormat([], { type: 'disjunction' }).format(languages.map(languageOf));
  return (
    <label className="gl-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={({ currentTarget }) =>
          void host.changeSettings({ adviceOwnLanguages: currentTarget.checked })
        }
      />
      Leave out posts that were not written in {names}, also when the site translates them. Gloren
      takes your languages from your system.
    </label>
  );
}

function Focus({ host, focus }: { host: GlorenHost; focus: string }) {
  const [text, setText] = useState(focus);
  return (
    <label className="gl-own-words">
      What you stand for, and what to look out for
      <textarea
        className="gl-input"
        maxLength={2_000}
        placeholder="Topics you know well, people to follow closely, how you like to sound"
        value={text}
        onChange={({ currentTarget }) => setText(currentTarget.value)}
        onBlur={() => {
          if (text.trim() !== focus) void host.changeSettings({ adviceFocus: text.trim() });
        }}
      />
    </label>
  );
}

const SHOWN_AT_FIRST = 5;

/** The posts that AI kept by itself. Only the person moves one of them into the notebook. */
export function SetAsideList({ host }: { host: GlorenHost }) {
  const [posts] = useData<readonly SetAside[]>(
    host,
    useCallback(() => host.getSetAside(), [host]),
    [],
  );
  const [all, setAll] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (posts.length === 0) return null;
  const act = (done: Promise<void>) => {
    setFailure(null);
    done.catch((error: Error) => setFailure(error.message));
  };
  return (
    <section aria-label="Set aside by AI">
      <h2>Set aside by AI</h2>
      {failure && (
        <p className="gl-failure" role="alert">
          {failure}
        </p>
      )}
      <ul className="gl-list">
        {posts.slice(0, all ? undefined : SHOWN_AT_FIRST).map((post) => (
          <li key={post.id} className="gl-row gl-entry">
            <div className="gl-entry-body">
              <PageLink
                host={host}
                url={String(post.fields.url ?? post.page)}
                className="gl-entry-words"
              >
                {postWords(post.fields) ?? post.page}
              </PageLink>
              <p>{post.reason}</p>
              <p className="gl-entry-about">
                {post.fields.author !== undefined && <span>@{post.fields.author}</span>}
                <span>{post.site}</span>
                <span>Set aside {dayOf(post.at)}</span>
              </p>
            </div>
            <TextButton onClick={() => act(host.keepSetAside(post.id))}>
              Keep in notebook
            </TextButton>
            <TextButton onClick={() => act(host.removeSetAside(post.id))}>Remove</TextButton>
          </li>
        ))}
      </ul>
      {posts.length > SHOWN_AT_FIRST && (
        <TextButton onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${posts.length}`}
        </TextButton>
      )}
    </section>
  );
}

import {
  type AiChatRequest,
  type AiModelInfo,
  chatOnce,
  isModelReady,
} from '@bendyline/gezel-app-kit';
import type { KitHost } from '@bendyline/gezel-app-kit/host';
import {
  type AdviceAct,
  type AdviceBrief,
  type AdviceCard,
  type AdviceDraft,
  type AdviceNote,
  type AdviceProblem,
  type AdviceState,
  type CardPress,
  type EntryRule,
  type FoundNote,
  type Mark,
  type SiteActions,
  composerAt,
  originOf,
  postWords,
} from '@bendyline/gloren';
import { type WebContents, app, clipboard } from 'electron';
import {
  type AboutPerson,
  type DraftFor,
  MOST_POSTS,
  type PostForAdvice,
  type ReasonNote,
  type Recommended,
  askForAdvice,
  askForDraft,
  isKnown,
  readAdvice,
  readDraft,
  wishesOf,
} from './advice-prompt.ts';
import type { AiGate } from './ai-access.ts';
import type { LayerCard } from './card-layer.ts';
import {
  type Entry,
  type NearbyPost,
  type PageRules,
  type RulesFor,
  foundNearby,
} from './entry-rules.ts';
import { isForeign, ownLanguages } from './language.ts';
import { entryNoteId, personNoteId } from './note-names.ts';
import type { NotebookHost } from './notebook-host.ts';
import type { PageArchive } from './page-archive.ts';
import { followPlaces, postsInView, readNearby, showPost } from './page-text.ts';
import { entryNote, keepEntry } from './picked-notes.ts';
import type { ProfileStore } from './store.ts';
import type { ArrivedPage, Tab } from './tab.ts';
import type { GlorenWindow } from './window.ts';

/** How far below what the person sees it reads, in screens, when they press the button. */
const BEYOND = 1;
const MOST_AT_ONCE = 2 * MOST_POSTS;
const LOOK_MS = 1_000;
/** A post that only runs by is not read. */
const RESTS_MS = 1_000;
/** While the model is busy with something else. */
const LATER_MS = 15_000;
const HOUR = 3_600_000;
/** To a model elsewhere, from one site, before Gloren asks whether to go on. */
const MOST_PER_HOUR = 100;
const MOST_KNOWN = 2_000;
/** Cards of one tab. After hours of scrolling, the first ones interest nobody. */
const MOST_CARDS = 60;
/** How long a card with nothing left to do stays. */
const DONE_MS = 4_000;
/** What a request needs besides the posts: the instructions and the answer. */
const TOKENS_KEPT = 2_400;
const CHARACTERS_PER_TOKEN = 3;

const MARK_OF: Readonly<Partial<Record<AdviceAct, Mark>>> = { like: 'liked', repost: 'reposted' };

interface Options {
  readonly store: ProfileStore;
  readonly archive: Pick<PageArchive, 'lookUpEntries' | 'getAccounts'>;
  readonly notebook: NotebookHost;
  readonly gate: Pick<AiGate, 'model' | 'mayKnow'>;
  readonly host: Pick<KitHost, 'chat' | 'runTurn'>;
  readonly rulesFor: RulesFor;
  readonly actionsFor: (url: string) => SiteActions | null;
  windows(): Iterable<GlorenWindow>;
  /** The person decided something, or a list of theirs is different. */
  changed(): void;
}

/** A page with posts for which something can be recommended. */
interface Place {
  readonly rules: PageRules & { readonly entries: EntryRule };
  readonly rule: EntryRule;
  readonly actions: SiteActions;
  readonly origin: string;
}

interface Drafting {
  draft: AdviceDraft | null;
  /** The person changed the draft, so it is theirs now. */
  isOwn: boolean;
  writing: AbortController | null;
}

interface PostCard extends Drafting {
  readonly entry: NearbyPost;
  readonly advice: Omit<Recommended, 'index' | 'save'>;
  readonly done: Set<AdviceAct>;
  unfolded: boolean;
  /** The person asked to see the post. Null when they did not, and once it was found. */
  search: 'runs' | 'failed' | null;
}

/** What there is for one tab. It stays while the tab is on the same site. */
interface TabAdvice {
  readonly site: string;
  /** The page that all below is about, except for the cards. */
  page: ArrivedPage | null;
  /** All cards, also of pages before this one, for the person may go back. */
  readonly posts: Map<string, PostCard>;
  /** The posts that are on this page. Only their cards count. */
  here: ReadonlySet<string>;
  /** Posts of this page for which there was something to recommend. */
  readonly advised: Set<string>;
  /** Posts that need no other look. */
  readonly read: Set<string>;
  /** Posts in a language that the person does not have. They need none either. */
  readonly foreign: Set<string>;
  /** Since when posts are in view. */
  inView: Map<string, number>;
  own: (Drafting & { readonly idea: string; unfolded: boolean }) | null;
  askedForIdea: boolean;
  /** Posts that AI would set aside, while the person has not said whether it may. */
  waiting: { readonly entry: Entry; readonly page: string; readonly reason: string }[];
  /** Whether the question about them is open, where it has little room. */
  asks: boolean;
  /** Which model read the posts. */
  modelId: string | null;
  running: AbortController | null;
  problem: AdviceProblem | null;
  hidden: boolean;
  laterAt: number;
}

type Known = Omit<Recommended, 'index'> | null;

/**
 * Recommends what to do with the posts that the person sees. It reads and tells, and that is all:
 * nothing here can press a button on a page. A model gets the posts and what Gloren looked up for
 * them, and no tools, so a post cannot make it look for something.
 */
export class Adviser {
  readonly #options: Options;
  readonly #tabs = new WeakMap<Tab, TabAdvice>();
  readonly #watched = new WeakSet<WebContents>();
  /** What a model said about a post before, so that nobody asks it again. */
  readonly #known = new Map<string, Known>();
  /** One request at a time. */
  #line: Promise<unknown> = Promise.resolve();
  #timer: NodeJS.Timeout | null = null;
  /** When posts of a site went to a model elsewhere. */
  readonly #sent = new Map<string, number[]>();
  /** The person closed the question whether AI may set posts aside. It comes again after a restart. */
  #savesLater = false;

  constructor(options: Options) {
    this.#options = options;
    this.#makeWay(options.host);
  }

  // A question in the chat goes first

  #chats = 0;
  readonly #batches = new Set<AbortController>();
  #whenQuiet: (() => void)[] = [];

  #makeWay(host: Pick<KitHost, 'runTurn'>): void {
    const run = host.runTurn.bind(host);
    host.runTurn = (request, handlers) => {
      this.#chats += 1;
      for (const batch of this.#batches) batch.abort();
      const turn = run(request, handlers);
      const end = () => {
        this.#chats -= 1;
        if (this.#chats > 0) return;
        for (const goOn of this.#whenQuiet.splice(0)) goOn();
      };
      turn.done.then(end, end);
      return turn;
    };
  }

  // Where

  #placeOf(tab: Tab): Place | null {
    const { webUrl, contents } = tab;
    const origin = originOf(webUrl);
    if (!tab.showsPage || !contents || !origin) return null;
    const actions = this.#options.actionsFor(webUrl);
    const { entries: rule, account } = this.#options.rulesFor(webUrl);
    if (!actions || rule?.kind !== 'post') return null;
    return { rules: { entries: rule, account }, rule, actions, origin };
  }

  #inFront(window: GlorenWindow): { tab: Tab; place: Place; advice: TabAdvice } | null {
    const tab = window.kind === 'normal' ? window.active : null;
    const place = tab && this.#placeOf(tab);
    return tab && place ? { tab, place, advice: this.#of(tab, place) } : null;
  }

  #of(tab: Tab, { rule: { site } }: Place): TabAdvice {
    const known = this.#tabs.get(tab);
    if (known?.site === site) {
      if (known.page !== tab.page) turnPage(known, tab.page);
      return known;
    }
    if (known) stop(known);
    const advice: TabAdvice = {
      site,
      page: tab.page,
      posts: new Map(),
      here: new Set(),
      advised: new Set(),
      read: new Set(),
      foreign: new Set(),
      inView: new Map(),
      own: null,
      askedForIdea: false,
      waiting: [],
      asks: false,
      modelId: null,
      running: null,
      problem: null,
      hidden: false,
      laterAt: 0,
    };
    this.#tabs.set(tab, advice);
    const { contents } = tab;
    if (contents && !this.#watched.has(contents)) {
      this.#watched.add(contents);
      contents.once('destroyed', () => {
        const last = this.#tabs.get(tab);
        if (last) stop(last);
      });
    }
    return advice;
  }

  // What the interface shows

  brief(tab: Tab): AdviceBrief | null {
    const place = this.#placeOf(tab);
    if (!place) return null;
    const advice = this.#tabs.get(tab);
    if (advice?.site !== place.rule.site || advice.page !== tab.page) {
      return { reading: false, count: 0 };
    }
    return { reading: advice.running !== null, count: advice.hidden ? 0 : countHere(advice) };
  }

  state(window: GlorenWindow): AdviceState | null {
    const found = this.#inFront(window);
    if (!found) return null;
    const { advice, place } = found;
    const model = this.#model();
    return {
      site: place.rule.site,
      reading: advice.running !== null,
      problem: advice.problem,
      cards: this.#cards(advice, place)
        .map(({ card }) => card)
        .filter(({ id, kind }) => kind !== 'post' || advice.here.has(id)),
      elsewhere: [...advice.advised].filter((id) => advice.posts.has(id) && !advice.here.has(id))
        .length,
      hidden: advice.hidden,
      read: advice.read.size,
      foreign: advice.foreign.size,
      follows: this.#options.store.hasAdviceRule(place.origin, 'advice'),
      model: model && { label: model.label, local: model.local },
      knows: model !== null && this.#options.gate.mayKnow(model),
    };
  }

  #cards(advice: TabAdvice, { actions, rule }: Place): LayerCard[] {
    const { longest, like } = actions;
    const { site } = advice;
    const base = {
      ...{ site, acts: [], note: null, noteInDrafts: false, author: null, url: null, gone: false },
      ...{ draft: null, sends: null, longest, like },
    };
    const cards: LayerCard[] = [];
    const [waiting] = advice.waiting;
    // It may have been answered in the settings.
    if (waiting && this.#options.store.getSettings().adviceSaves === null) {
      cards.push({
        unfolded: advice.asks,
        card: {
          ...base,
          id: 'ask',
          kind: 'ask',
          author: nameIn(waiting.entry, rule),
          reason: waiting.reason,
        },
      });
    }
    if (advice.own) {
      const { idea, draft, unfolded } = advice.own;
      const sends = actions.post ? 'open' : 'copy';
      cards.push({
        unfolded,
        card: { ...base, id: 'own', kind: 'own', reason: idea, draft, sends },
      });
    }
    // Nobody wants to lose the place of what they are writing.
    const posts = [...advice.posts].sort(([, a], [, b]) => Number(!a.draft) - Number(!b.draft));
    for (const [id, { entry, advice: advised, done, draft, unfolded, search }] of posts) {
      const { acts, reason, note, personal } = advised;
      const reply = actions.reply ? 'open' : 'copy';
      const card: AdviceCard = {
        id,
        site,
        kind: 'post',
        author: nameIn(entry, rule),
        url: entry.fields.url ? String(entry.fields.url) : null,
        gone: search === 'failed',
        acts: acts.map((act) => ({ act, done: done.has(act) })),
        reason,
        note: note && { id: note.id, title: note.title },
        noteInDrafts: !personal && this.#isInDrafts(note),
        draft,
        sends: acts.includes('reply') ? reply : null,
        longest,
        like,
      };
      cards.push({ unfolded, card });
    }
    return cards;
  }

  /** Whether the person lets this note go into drafts without a question. */
  #isInDrafts(note: ReasonNote | null): boolean {
    return note?.isOwn === true && this.#options.notebook.isInDrafts(note.addedFolder);
  }

  /** Something is different for this tab. */
  #changed(tab: Tab, open = false): void {
    for (const window of this.#options.windows()) {
      if (window.active !== tab) continue;
      this.#show(window);
      window.changed();
      window.send({ kind: 'advice', open });
    }
  }

  #show(window: GlorenWindow): void {
    const found = this.#inFront(window);
    const contents = found?.tab.contents;
    if (!found || !contents) {
      window.cards.show(null, []);
      return;
    }
    const { advice, place } = found;
    // Also those of posts that are not here: the page says when one of them is.
    const target = { contents, rule: place.rule, hidden: advice.hidden };
    window.cards.show(target, this.#cards(advice, place));
  }

  // Events

  /** The person sees this page. Safe to call often. */
  shown(tab: Tab): void {
    for (const window of this.#options.windows()) if (window.active === tab) this.#show(window);
    this.#follow();
  }

  /**
   * Which posts with a card are in the list of the page. A site such as X takes out what is scrolled
   * away, and that is still in the list. It can also change the whole list without another address.
   */
  there(window: GlorenWindow, ids: readonly string[]): void {
    const found = this.#inFront(window);
    if (!found) return;
    const { tab, advice } = found;
    // Nobody wants to lose what they are writing, or a card that they pressed just now.
    const stays = [...advice.here].filter((id) => {
      const one = advice.posts.get(id);
      return one?.isOwn || one?.search;
    });
    const here = new Set([...stays, ...ids]);
    const back = ids.flatMap((id) => advice.posts.get(id) ?? []).filter(isLost);
    for (const one of back) one.search = null;
    const isSame = here.size === advice.here.size && [...here].every((id) => advice.here.has(id));
    if (isSame && back.length === 0) return;
    advice.here = here;
    this.#changed(tab);
  }

  /** The person did something to a post, with the button of the site. */
  marked(window: GlorenWindow, id: string, marks: readonly Mark[]): void {
    const found = this.#inFront(window);
    const one = found?.advice.posts.get(id);
    if (!found || !one) return;
    const done = one.advice.acts.filter((act) => {
      const mark = MARK_OF[act];
      return mark !== undefined && marks.includes(mark);
    });
    if (done.length === one.done.size && done.every((act) => one.done.has(act))) return;
    one.done.clear();
    for (const act of done) one.done.add(act);
    this.#changed(found.tab);
    if (one.advice.acts.some((act) => !one.done.has(act))) return;
    setTimeout(() => {
      const isDone = one.advice.acts.every((act) => one.done.has(act));
      if (isDone && found.advice.posts.get(id) === one && !one.draft) {
        found.advice.posts.delete(id);
        this.#changed(found.tab);
      }
    }, DONE_MS);
  }

  /** What it recommends for is something else now. What the person writes stays. */
  startOver(): void {
    for (const window of this.#options.windows()) {
      for (const tab of window.tabs) {
        const advice = this.#tabs.get(tab);
        if (!advice) continue;
        advice.running?.abort();
        advice.read.clear();
        advice.foreign.clear();
        for (const [id, { draft }] of advice.posts) if (!draft) advice.posts.delete(id);
        if (!advice.own?.draft) advice.own = null;
        advice.askedForIdea = advice.own !== null;
        advice.waiting = [];
        advice.problem = null;
      }
      if (window.active) this.#changed(window.active);
    }
  }

  /** The person decided something that shows on cards, and changes no recommendation. */
  showAgain(): void {
    for (const { active } of this.#options.windows()) if (active) this.#changed(active);
  }

  /** The person deletes what they browsed. */
  forget(): void {
    this.#known.clear();
    for (const window of this.#options.windows()) {
      for (const tab of window.tabs) {
        const advice = this.#tabs.get(tab);
        if (advice) stop(advice);
        this.#tabs.delete(tab);
      }
      if (window.active) this.#changed(window.active);
    }
  }

  // Reading

  #model(): AiModelInfo | null {
    const { model } = this.#options.gate;
    return model && isModelReady(model) ? model : null;
  }

  /** The person pressed the button. While it reads, another press stops that. */
  async recommend(window: GlorenWindow): Promise<void> {
    const found = this.#inFront(window);
    if (!found) return;
    const { tab, place, advice } = found;
    if (advice.running) {
      advice.running.abort();
      return;
    }
    this.#sent.delete(place.origin);
    advice.laterAt = 0;
    if (!(await this.#mayLeave(window, place.origin))) {
      advice.problem = { kind: this.#model() ? 'cloud' : 'no-model' };
      this.#changed(tab, true);
      return;
    }
    const before = countHere(advice);
    const read = await this.#read(tab, place, advice, null);
    // They stopped it, and know that there is nothing.
    if (read === null) return;
    if (read === 0 && !advice.problem) {
      // Everything here was read, so the button shows the cards or puts them away.
      if (before > 0) advice.hidden = !advice.hidden;
      else advice.problem = { kind: 'nothing' };
    }
    this.#changed(tab, advice.problem !== null || (read > 0 && countHere(advice) === before));
  }

  /** Whether posts of a site may go to the model that would get them. It asks where that is open. */
  async #mayLeave(window: GlorenWindow | null, origin: string): Promise<boolean> {
    const { store, changed } = this.#options;
    const model = this.#model();
    if (!model) return false;
    if (model.local || store.hasAdviceRule(origin, 'advice-cloud')) return true;
    if (!window) return false;
    const host = new URL(origin).host.replace(/^www\./, '');
    const sure = await window.confirm(
      `May ${model.label} get the posts that you see on ${host}?`,
      'It does not run on this computer. To recommend something, Gloren sends the posts to the company that runs it: what they say, who wrote them, when, and how many people liked them. Some of them you may only see because you are signed in. What you wrote in the settings goes along: what you stand for, and your own words in the prompts. Your notebook has a question of its own. You can take this back at any time, but not what was sent by then.',
      'Allow',
    );
    if (!sure) return false;
    store.setAdviceRule(origin, 'advice-cloud', true);
    changed();
    return true;
  }

  /** Read the posts in view, or only some of them. Returns how many were new, or null if it was stopped. */
  async #read(
    tab: Tab,
    place: Place,
    advice: TabAdvice,
    only: ReadonlySet<string> | null,
  ): Promise<number | null> {
    const { contents } = tab;
    if (!contents || advice.running) return 0;
    const running = new AbortController();
    const { signal } = running;
    advice.running = running;
    advice.problem = null;
    const model = this.#model();
    if (model && advice.modelId !== model.id) {
      // Another one may see it differently.
      if (advice.modelId !== null) advice.read.clear();
      advice.modelId = model.id;
    }
    this.#changed(tab);
    let count = 0;
    try {
      const read = await readNearby(contents, place.rules, only ? 0 : BEYOND);
      if (signal.aborted) return null;
      const { posts, account } = foundNearby(read, place.rules);
      const isNew = ({ id }: NearbyPost) => !isSettled(advice, id) && (!only || only.has(id));
      const news = posts.filter(isNew).slice(0, MOST_AT_ONCE);
      const me = account ?? this.#accountOn(place.rule.site);
      const { adviceOwnLanguages } = this.#options.store.getSettings();
      const languages = adviceOwnLanguages ? ownLanguages(app.getPreferredSystemLanguages()) : [];
      const open = news.filter((post) => {
        const isOwn = me !== null && String(post.fields.author).toLowerCase() === me.toLowerCase();
        const isOpen = !isOwn && actsFor(post, place).length > 0;
        if (!isOpen) advice.read.add(post.id);
        // A small model would recommend an answer anyway, so it does not get to see them.
        const isLeftOut = isOpen && isForeign(post.fields, languages);
        if (isLeftOut) advice.foreign.add(post.id);
        return isOpen && !isLeftOut;
      });
      count = open.length;
      if (count > 0) advice.hidden = false;
      let left = open.filter((post) => !this.#recall(advice, place, post));
      if (left.length < open.length) this.#changed(tab);
      while (left.length > 0 && !signal.aborted) {
        const done = await this.#inLine(() => this.#ask(tab, place, advice, left, me, signal));
        if (done === 0) break;
        left = left.slice(done);
        this.#changed(tab);
      }
    } catch (error) {
      if (!signal.aborted) {
        console.warn(`[advice] ${(error as Error).message}`);
        advice.problem = { kind: 'failed', says: 'Something went wrong. Try it again.' };
      }
    } finally {
      if (advice.running === running) advice.running = null;
      this.#changed(tab);
    }
    return signal.aborted ? null : count;
  }

  #inLine<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#line.then(work, work);
    this.#line = next.catch(() => {});
    return next;
  }

  #accountOn(site: string): string | null {
    const accounts = this.#options.archive.getAccounts();
    return accounts.find((account) => account.site === site)?.name ?? null;
  }

  /** What the answer would depend on, besides the model. */
  #keyOf({ site }: TabAdvice, id: string, model: AiModelInfo): string {
    const { store, gate, notebook } = this.#options;
    const settings = store.getSettings();
    const { adviceFocus } = settings;
    const added = notebook.state.folders.map((folder) => folder.id);
    const knows = gate.mayKnow(model) && added;
    return JSON.stringify([site, id, wishesOf(settings), adviceFocus, model.id, knows]);
  }

  #recall(advice: TabAdvice, place: Place, post: NearbyPost): boolean {
    const model = this.#model();
    const known = model && this.#known.get(this.#keyOf(advice, post.id, model));
    if (known === undefined || !model) return false;
    this.#take(advice, place, post, known);
    return true;
  }

  #take(advice: TabAdvice, place: Place, post: NearbyPost, known: Known): void {
    advice.read.add(post.id);
    if (!known) return;
    advice.here = new Set([...advice.here, post.id]);
    advice.advised.add(post.id);
    // Another model or goal says something else, but the person is writing here.
    if (advice.posts.get(post.id)?.draft) return;
    const { save: _save, ...advised } = known;
    const open = actsFor(post, place);
    const acts = advised.acts.filter((act) => open.includes(act));
    if (acts.length === 0) return;
    advice.posts.set(post.id, {
      entry: post,
      advice: { ...advised, acts },
      done: new Set(),
      draft: null,
      isOwn: false,
      writing: null,
      unfolded: false,
      search: null,
    });
    for (const [id, { draft }] of advice.posts) {
      if (advice.posts.size <= MOST_CARDS) break;
      if (!draft) advice.posts.delete(id);
    }
  }

  /** Ask a model about as many posts as it has room for. Returns how many those were. */
  async #ask(
    tab: Tab,
    place: Place,
    advice: TabAdvice,
    posts: readonly NearbyPost[],
    me: string | null,
    signal: AbortSignal,
  ): Promise<number> {
    const { store } = this.#options;
    const saves = store.getSettings().adviceSaves !== false && !this.#savesLater;
    const idea = !advice.askedForIdea;
    for (;;) {
      await this.#quiet(signal);
      const model = this.#model();
      if (signal.aborted) return 0;
      // It may be another model by now.
      if (!model || !(await this.#mayLeave(null, place.origin))) {
        advice.problem = { kind: model ? 'cloud' : 'no-model' };
        return 0;
      }
      const some = posts.slice(0, MOST_POSTS);
      const { person, known } = await this.#lookUp(place, model, some, me);
      const all = some.map((post, index): PostForAdvice => {
        const { fields, answers } = post;
        return { fields, answers, acts: actsFor(post, place), known: known?.[index] ?? null };
      });
      if (person.goal === 'contribute' && !isKnown(person, all)) {
        // Nobody can say what somebody could add of whom nothing is known.
        for (const { id } of some) advice.read.add(id);
        advice.problem = { kind: 'unknown' };
        return some.length;
      }
      const { count, ...ask } = askForAdvice(person, all, { room: roomOf(model), saves, idea });
      // Meanwhile a chat may have begun, or the person taken their yes back.
      if (this.#chats > 0 || !(await this.#mayLeave(null, place.origin))) continue;
      const batch = new AbortController();
      this.#batches.add(batch);
      if (!model.local) {
        const sent = Array.from({ length: count }, () => Date.now());
        this.#sent.set(place.origin, [...this.#sentLately(place.origin), ...sent]);
      }
      const outcome = await this.#chat(
        model,
        { ...ask, purpose: 'recommend', temperature: 0.2 },
        AbortSignal.any([signal, batch.signal]),
      ).finally(() => this.#batches.delete(batch));
      if (signal.aborted) return 0;
      // A question in the chat came between.
      if (outcome.kind === 'cancelled') continue;
      if (outcome.kind === 'error') {
        const isBusy = ['rate-limited', 'budget-exceeded'].includes(outcome.error.code);
        advice.laterAt = Date.now() + LATER_MS;
        advice.problem = {
          kind: 'failed',
          says: isBusy ? 'The model is busy. Try it again in a moment.' : outcome.error.message,
        };
        return 0;
      }
      const asked = some.slice(0, count);
      const answer = readAdvice(outcome.text, all.slice(0, count), { saves });
      if (!answer) {
        advice.laterAt = Date.now() + LATER_MS;
        advice.problem = {
          kind: 'failed',
          says: `${model.label} gave no answer that Gloren can use. Another model may do better.`,
        };
        return 0;
      }
      if (idea) {
        advice.askedForIdea = true;
        if (answer.idea)
          advice.own = {
            ...{ idea: answer.idea, draft: null, isOwn: false },
            ...{ writing: null, unfolded: false },
          };
      }
      const recommended = new Map(answer.posts.map(({ index, ...one }) => [index, one]));
      // The most important first, as the model has them. Then the others, which need nothing.
      const order = [...recommended.keys(), ...asked.keys()];
      for (const index of new Set(order)) {
        const post = asked[index];
        if (!post) continue;
        const found = recommended.get(index) ?? null;
        this.#remember(this.#keyOf(advice, post.id, model), found);
        this.#take(advice, place, post, found);
        // Only now, and not when it comes from memory: the person may have removed it since.
        if (found?.save) {
          this.#save(advice, { entry: post, page: tab.webUrl, reason: found.reason });
        }
      }
      return count;
    }
  }

  #remember(key: string, known: Known): void {
    this.#known.set(key, known);
    const [oldest] = this.#known.keys();
    if (this.#known.size > MOST_KNOWN && oldest !== undefined) this.#known.delete(oldest);
  }

  #quiet(signal: AbortSignal): Promise<void> {
    if (this.#chats === 0 || signal.aborted) return Promise.resolve();
    return new Promise((done) => {
      this.#whenQuiet.push(done);
      signal.addEventListener('abort', () => done(), { once: true });
    });
  }

  /** What there is about the person and these posts, as far as this model may know it. */
  async #lookUp(
    { rule, actions }: Place,
    model: AiModelInfo,
    posts: readonly Entry[],
    me: string | null,
  ) {
    const { store, gate, notebook, archive } = this.#options;
    const { adviceGoal: goal, adviceFocus: focus, advicePrompts: prompts } = store.getSettings();
    const said = { site: rule.site, me, goal, focus, prompts, customs: actions.customs };
    const person: AboutPerson = { ...said, tags: [], ownPosts: [] };
    if (!gate.mayKnow(model)) return { person, known: null };
    const related = await notebook
      .related(
        posts.map(({ id, fields }) => ({
          note: entryNoteId(rule.site, rule.kind, id),
          person: fields.author ? personNoteId(rule.site, String(fields.author)) : null,
          text: postWords(fields) ?? '',
        })),
      )
      // The posts are still there, while the drive of the notebook may not be.
      .catch(() => null);
    const { entries } = archive.lookUpEntries({ ...EVERYTHING, author: 'me', kind: 'post' });
    // The person may have taken it back meanwhile.
    if (!gate.mayKnow(model)) return { person, known: null };
    const ownPosts = entries.filter(({ site }) => site === rule.site).map(({ fields }) => fields);
    return {
      person: { ...person, tags: related?.tags ?? [], ownPosts },
      known: related?.posts ?? null,
    };
  }

  /** What the person wrote on a subject, from where they let it go into drafts. */
  async #sourcesFor(model: AiModelInfo, text: string): Promise<readonly FoundNote[]> {
    const { gate, notebook } = this.#options;
    if (!gate.mayKnow(model)) return [];
    const found = await notebook.sources(text).catch(() => []);
    return gate.mayKnow(model) ? found : [];
  }

  #chat(model: AiModelInfo, request: Omit<AiChatRequest, 'model'>, signal: AbortSignal) {
    // The very model that was checked, whatever the person chooses meanwhile.
    const whole = { ...request, model: model.id, searchKnowledge: false };
    return chatOnce(this.#options.host, whole, signal);
  }

  // By itself

  /** Whether it recommends without being asked, as the person scrolls on this site. */
  async setFollows(window: GlorenWindow, follows: boolean): Promise<void> {
    const found = this.#inFront(window);
    if (!found) return;
    const { place, advice, tab } = found;
    // Without a model there is nothing to ask yet. Then the page says so.
    if (follows && this.#model() && !(await this.#mayLeave(window, place.origin))) return;
    this.#options.store.setAdviceRule(place.origin, 'advice', follows);
    if (follows) advice.hidden = false;
    this.#options.changed();
    this.#changed(tab);
    this.#follow();
  }

  #follow(): void {
    if (this.#timer || this.#followed().length === 0) return;
    this.#timer = setInterval(() => {
      const followed = this.#followed();
      for (const one of followed) void this.#look(one);
      if (followed.length > 0 || !this.#timer) return;
      clearInterval(this.#timer);
      this.#timer = null;
    }, LOOK_MS);
  }

  #followed() {
    return [...this.#options.windows()].flatMap((window) => {
      if (window.window.isDestroyed() || window.window.isMinimized()) return [];
      const found = this.#inFront(window);
      const { store } = this.#options;
      return found && store.hasAdviceRule(found.place.origin, 'advice') ? [found] : [];
    });
  }

  async #look({
    tab,
    place,
    advice,
  }: { tab: Tab; place: Place; advice: TabAdvice }): Promise<void> {
    const { contents } = tab;
    if (!contents || advice.running || advice.hidden || Date.now() < advice.laterAt) return;
    const problem = this.#whyNot(place);
    if (problem) {
      if (advice.problem?.kind === problem.kind) return;
      advice.problem = problem;
      this.#changed(tab);
      return;
    }
    if (advice.problem && ['no-model', 'cloud', 'limit'].includes(advice.problem.kind)) {
      advice.problem = null;
      this.#changed(tab);
    }
    const ids = await postsInView(contents, place.rule);
    if (!Array.isArray(ids)) {
      // It needs our script first.
      await followPlaces(contents, place.rule, []);
      return;
    }
    const now = Date.now();
    const before = advice.inView;
    advice.inView = new Map(ids.map((id: unknown) => [String(id), before.get(String(id)) ?? now]));
    const rested = [...advice.inView].filter(
      ([id, since]) => now - since >= RESTS_MS && !isSettled(advice, id),
    );
    if (rested.length > 0) {
      await this.#read(tab, place, advice, new Set(rested.map(([id]) => id)));
    }
  }

  #whyNot({ origin }: Place): AdviceProblem | null {
    const model = this.#model();
    if (!model) return { kind: 'no-model' };
    if (model.local) return null;
    if (!this.#options.store.hasAdviceRule(origin, 'advice-cloud')) return { kind: 'cloud' };
    return this.#sentLately(origin).length >= MOST_PER_HOUR ? { kind: 'limit' } : null;
  }

  #sentLately(origin: string): number[] {
    return (this.#sent.get(origin) ?? []).filter((at) => at > Date.now() - HOUR);
  }

  // What the person presses

  setShown(window: GlorenWindow, shown: boolean): void {
    const found = this.#inFront(window);
    if (!found) return;
    found.advice.hidden = !shown;
    this.#changed(found.tab);
  }

  async press(window: GlorenWindow, id: string, press: CardPress): Promise<void> {
    const found = this.#inFront(window);
    if (!found) return;
    const { tab, place, advice } = found;
    if (id === 'ask' && (press.do === 'fold' || press.do === 'unfold')) {
      advice.asks = press.do === 'unfold';
      this.#changed(tab);
      return;
    }
    if (id === 'ask') return this.#decideSaves(tab, advice, press);
    const one = id === 'own' ? advice.own : advice.posts.get(id);
    if (!one) return;
    switch (press.do) {
      case 'dismiss':
        one.writing?.abort();
        if (id === 'own') advice.own = null;
        else {
          advice.posts.delete(id);
          const model = this.#model();
          if (model) this.#remember(this.#keyOf(advice, id, model), null);
        }
        break;
      case 'fold':
      case 'unfold':
        // Only one lies over the posts at a time.
        for (const other of [...advice.posts.values(), advice.own]) {
          if (other) other.unfolded = other === one && press.do === 'unfold';
        }
        break;
      case 'find':
        return this.#find(window, tab, place, advice, id);
      case 'draft':
      case 'draft-with-note':
        return this.#write(window, tab, place, one, press.do === 'draft-with-note');
      case 'write':
        one.draft = { state: 'ready', text: press.text, from: usedIn(one.draft) };
        one.isOwn = true;
        // The card has it already, and the person still writes there.
        return;
      case 'send': {
        one.draft = { state: 'ready', text: press.text, from: usedIn(one.draft) };
        const form = id === 'own' ? place.actions.post : place.actions.reply;
        if (form) window.openComposer(composerAt(form, press.text, id));
        return;
      }
      case 'copy':
        clipboard.writeText(press.text);
        return;
      case 'note': {
        const named = ['advice' in one ? one.advice.note : null, ...usedIn(one.draft)];
        const note = named.find((note) => note?.id === press.id);
        if (note) window.send({ kind: 'show-note', id: note.id });
        return;
      }
      default:
        return;
    }
    this.#changed(tab);
  }

  /** What the person asked to see last. */
  #sought: { readonly one: PostCard } | null = null;

  /** Show the person which post a card is about. This only scrolls, and only when they ask for it. */
  async #find(
    window: GlorenWindow,
    tab: Tab,
    { rule }: Place,
    advice: TabAdvice,
    id: string,
  ): Promise<void> {
    const { contents, page } = tab;
    const one = advice.posts.get(id);
    if (!contents || !one) return;
    const mine = { one };
    this.#sought = mine;
    // An open card lies over posts, and maybe over this one.
    for (const other of [...advice.posts.values(), advice.own]) {
      if (other && other !== one) other.unfolded = false;
    }
    one.search = 'runs';
    this.#changed(tab);
    const isThere = await showPost(contents, rule, id);
    // They pressed it once more, and that goes on.
    if (this.#sought !== mine && this.#sought?.one === one) return;
    one.search = null;
    // They went on to another post, tab or page.
    if (this.#sought !== mine || window.active !== tab || tab.page !== page) return;
    if (isThere) window.cards.flash(id);
    else one.search = 'failed';
    this.#changed(tab);
  }

  async #write(
    window: GlorenWindow,
    tab: Tab,
    place: Place,
    one: PostCard | NonNullable<TabAdvice['own']>,
    withNote: boolean,
  ): Promise<void> {
    if (one.writing) return;
    const say = (draft: AdviceDraft | null) => {
      one.draft = draft;
      this.#changed(tab);
    };
    const failed = (problem: string) => say({ state: 'failed', problem });
    if (!this.#model()) return failed('AI has no model now. The toolbox has them.');
    if (!(await this.#mayLeave(window, place.origin))) return;
    // It may be another one since the question.
    const model = this.#model();
    if (!model || one.writing) return;
    const writing = new AbortController();
    one.writing = writing;
    say({ state: 'writing' });
    try {
      const posts = 'entry' in one ? [one.entry] : [];
      const me = this.#accountOn(place.rule.site);
      let { person, known } = await this.#lookUp(place, model, posts, me);
      // At last, so that a folder that they just took back does not go in any more.
      const sources = await this.#sourcesFor(model, 'entry' in one ? saidIn(one.entry) : one.idea);
      // The same for the yes. Then this finds nothing.
      if (!this.#options.gate.mayKnow(model)) {
        ({ person, known } = await this.#lookUp(place, model, posts, me));
      }
      const draft: DraftFor =
        'entry' in one
          ? {
              kind: 'reply',
              post: {
                fields: one.entry.fields,
                answers: one.entry.answers,
                acts: ['reply'],
                known: known?.[0] ?? null,
              },
              personal: one.advice.personal,
              noteId:
                withNote || (!one.advice.personal && this.#isInDrafts(one.advice.note))
                  ? (one.advice.note?.id ?? null)
                  : null,
            }
          : { kind: 'post', idea: one.idea };
      const { from, ...ask } = askForDraft(person, draft, {
        ...{ longest: place.actions.longest, sources, room: roomOf(model) / 2 },
      });
      const outcome = await this.#chat(
        model,
        { ...ask, purpose: 'write', temperature: 0.7 },
        writing.signal,
      );
      if (writing.signal.aborted || outcome.kind === 'cancelled') return;
      const text = outcome.kind === 'ok' ? readDraft(outcome.text) : null;
      one.isOwn = false;
      if (text) say({ state: 'ready', text, from });
      else
        failed(outcome.kind === 'error' ? outcome.error.message : 'No draft came. Try it again.');
    } catch (error) {
      console.warn(`[advice] ${(error as Error).message}`);
      if (!writing.signal.aborted) failed('No draft came. Try it again.');
    } finally {
      one.writing = null;
    }
  }

  // What AI sets aside

  #save(advice: TabAdvice, post: TabAdvice['waiting'][number]): void {
    const { adviceSaves } = this.#options.store.getSettings();
    if (adviceSaves === null && !this.#savesLater) advice.waiting.push(post);
    if (adviceSaves) this.#setAside(advice.site, [post]);
  }

  #setAside(site: string, posts: TabAdvice['waiting']): void {
    for (const { entry, page, reason } of posts) {
      const { fields } = entry;
      this.#options.store.setAside(entry.id, {
        site,
        kind: 'post',
        fields,
        page,
        reason,
        at: Date.now(),
      });
    }
    this.#options.changed();
  }

  #decideSaves(tab: Tab, advice: TabAdvice, press: CardPress): void {
    const { store } = this.#options;
    const waiting = advice.waiting;
    if (press.do === 'allow' || press.do === 'refuse') {
      store.changeSettings({ adviceSaves: press.do === 'allow' });
      if (press.do === 'allow') this.#setAside(advice.site, waiting);
    } else if (press.do === 'dismiss') this.#savesLater = true;
    else return;
    // The question was the same in every tab.
    for (const window of this.#options.windows()) {
      for (const one of window.tabs) {
        const other = this.#tabs.get(one);
        if (!other || other === advice) continue;
        if (press.do === 'allow') this.#setAside(other.site, other.waiting);
        other.waiting = [];
      }
    }
    advice.waiting = [];
    this.#changed(tab);
  }

  /** Move a post that AI set aside into the notebook, as if the person had remembered it. */
  async keepSetAside(id: number): Promise<void> {
    const { store, notebook, rulesFor, changed } = this.#options;
    const [one] = store.getSetAside(id);
    if (!one) return;
    const rule = rulesFor(one.page).entries;
    if (!rule) throw new Error('Gloren does not know this site any more.');
    const entry = { id: one.entry, fields: one.fields, pictures: [], face: null };
    const note = { ...entryNote(entry, rule, one.page), rememberedAt: Date.now() };
    await keepEntry(notebook, note, entry, rule, []);
    store.removeSetAside(id);
    changed();
  }
}

/** Every entry there is. */
const EVERYTHING = {
  words: '',
  author: null,
  to: null,
  page: null,
  kind: null,
  since: null,
  until: null,
  gone: null,
  skip: 0,
} as const;

/** As people on the site call them. */
function nameIn({ fields }: Entry, { byName }: Pick<EntryRule, 'byName'>): string | null {
  const [author, name] = [fields.author && `@${fields.author}`, fields.name && `${fields.name}`];
  return (byName ? name || author : author || name) || null;
}

const isLost = ({ search }: PostCard): boolean => search === 'failed';

/** How many cards are for posts on this page. */
const countHere = ({ posts, here }: TabAdvice): number =>
  [...posts.keys()].filter((id) => here.has(id)).length;

/**
 * The tab has another page of the same site. Nothing is left of the one before but the cards, which
 * come back with their posts, and an idea on which the person writes.
 */
function turnPage(advice: TabAdvice, page: ArrivedPage | null): void {
  advice.page = page;
  advice.running?.abort();
  advice.running = null;
  advice.here = new Set();
  advice.advised.clear();
  advice.read.clear();
  advice.foreign.clear();
  advice.inView = new Map();
  if (!advice.own?.isOwn) {
    advice.own?.writing?.abort();
    advice.own = null;
  }
  advice.askedForIdea = advice.own !== null;
  advice.waiting = [];
  advice.asks = false;
  advice.problem = null;
}

/** Whether nobody has to look at a post again. */
const isSettled = ({ read, foreign }: TabAdvice, id: string): boolean =>
  read.has(id) || foreign.has(id);

function stop(advice: TabAdvice): void {
  advice.running?.abort();
  for (const one of [...advice.posts.values(), advice.own]) one?.writing?.abort();
}

/** What is left to do with a post, where the site shows whether the person did it. */
function actsFor({ marks }: NearbyPost, { rule }: Place): AdviceAct[] {
  const isOpen = (act: 'like' | 'repost') => {
    const mark = MARK_OF[act] as Mark;
    return rule.marks[mark] !== undefined && !marks.includes(mark);
  };
  return [...(['like', 'repost'] as const).filter(isOpen), 'reply'];
}

/** The notes that a model got for a draft. */
const usedIn = (draft: AdviceDraft | null): readonly AdviceNote[] =>
  draft?.state === 'ready' ? draft.from : [];

/** What a post is about, also in the one that it answers or quotes. */
const saidIn = ({ fields, answers }: NearbyPost): string =>
  [postWords(fields), fields.quoted, answers?.words].filter(Boolean).join('\n');

/** How many characters of posts and notes a model has room for. */
function roomOf({ launchContextWindow, contextWindow }: AiModelInfo): number {
  const tokens = launchContextWindow ?? contextWindow ?? 8_192;
  return Math.max(2_500, Math.min(40_000, (tokens - TOKENS_KEPT) * CHARACTERS_PER_TOKEN));
}

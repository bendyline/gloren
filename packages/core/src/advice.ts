/**
 * What AI recommends to do with the posts on a page. It only recommends: the person presses the
 * buttons of the site, and sends each reply themselves.
 */
import type { EntryFields, EntryKind } from './entries.ts';

/** What a person can do with a post of somebody else, and AI can recommend. */
export const ADVICE_ACTS = ['like', 'repost', 'reply'] as const;
export type AdviceAct = (typeof ADVICE_ACTS)[number];

/** What a site calls a like, such as `Upvote` and `Upvoted`, and the icon for it. */
export interface LikeName {
  readonly name: string;
  readonly done: string;
  readonly icon: 'like' | 'arrow';
}

/** A note of the person, as a card names it. */
export interface AdviceNote {
  readonly id: string;
  readonly title: string;
}

/** Words for a reply or for a post, which the person changes and sends. */
export type AdviceDraft =
  | { readonly state: 'writing' }
  | {
      readonly state: 'ready';
      readonly text: string;
      /** The notes that the model got for it, for others will read what it took from them. */
      readonly from: readonly AdviceNote[];
    }
  | { readonly state: 'failed'; readonly problem: string };

/** One card that floats over the page. */
export interface AdviceCard {
  /** Of the post it is beside. `own` and `ask` are in the corner of the page. */
  readonly id: string;
  readonly site: string;
  /** A post of somebody, an idea for one of the person's own, or a question from Gloren. */
  readonly kind: 'post' | 'own' | 'ask';
  /** Who wrote the post. */
  readonly author: string | null;
  /** The page of the post itself. */
  readonly url: string | null;
  /** The person asked to see the post, and it is not on the page any more. */
  readonly gone: boolean;
  readonly acts: readonly { readonly act: AdviceAct; readonly done: boolean }[];
  /** Null where a like is called so. */
  readonly like: LikeName | null;
  /** Why, in the words of a model that read what strangers wrote. */
  readonly reason: string;
  /** The note it is based on. */
  readonly note: AdviceNote | null;
  /** The person lets this note go into drafts, so it does without a question. */
  readonly noteInDrafts: boolean;
  readonly draft: AdviceDraft | null;
  /** How the draft gets to the site: in its own composer, or by hand. */
  readonly sends: 'open' | 'copy' | null;
  /** How many characters the site takes. */
  readonly longest: number | null;
}

/** A whole card, or only a small mark at the edge of the post where a card has no room. */
export type CardForm = 'card' | 'mark';

/** What the app tells the page of a card. */
export interface CardShown {
  readonly card: AdviceCard;
  readonly form: CardForm;
  /** It is open in place of its mark, and can go back to it. */
  readonly folds: boolean;
  /** The person asked where it is. */
  readonly flashes: boolean;
}

/** What the person pressed on a card. */
export type CardPress =
  | { readonly do: 'dismiss' | 'unfold' | 'fold' | 'allow' | 'refuse' }
  /** Open one of the notes that the card names. */
  | { readonly do: 'note'; readonly id: string }
  /** Bring the post into view, and flash what is beside it. */
  | { readonly do: 'find' }
  /** Without the second, a draft only knows what the person lets into all drafts. */
  | { readonly do: 'draft' | 'draft-with-note' }
  /** They changed the draft, want to send it on the site, or copied it. */
  | { readonly do: 'write' | 'send' | 'copy'; readonly text: string };

/** What the small preload script of a card gives to its page. It reaches nothing else of the app. */
export interface CardHost {
  /** Starts with what the card shows now. */
  onShow(listener: (shown: CardShown) => void): void;
  /** How high the card is, which only its page can measure. */
  sized(height: number): Promise<void>;
  press(press: CardPress): Promise<void>;
}

export const CARD_CHANNELS = {
  show: 'gloren-card:show',
  ready: 'gloren-card:ready',
  sized: 'gloren-card:sized',
  press: 'gloren-card:press',
} as const;

/** What it recommends posts for. */
export const ADVICE_GOALS = ['standing', 'contribute'] as const;
export type AdviceGoal = (typeof ADVICE_GOALS)[number];

/**
 * The parts of a prompt that the person can put into their own words: what each goal means, when to
 * recommend what, and how a draft sounds. The rest keeps the answers readable for Gloren, and strangers
 * from giving orders, so it stays as it is.
 */
export const PROMPT_PARTS = [...ADVICE_GOALS, ...ADVICE_ACTS, 'draft'] as const;
export type PromptPart = (typeof PROMPT_PARTS)[number];
/** In characters. With much more, a small model loses the thread. */
export const LONGEST_PART = 1_500;

export interface AdvicePrompts {
  /** Each part in Gloren's own words. */
  readonly parts: Readonly<Record<PromptPart, string>>;
  /** All that a model is told before it gets the posts, with what the person changed. */
  readonly whole: { readonly advice: string; readonly draft: string };
}

/** Why there is nothing, or nothing more. */
export type AdviceProblem =
  /** AI is off, or has no model. */
  | { readonly kind: 'no-model' }
  /** The model does not run here, and the person has not said yes to that for the site. */
  | { readonly kind: 'cloud' }
  /** Many posts went to such a model within an hour. It goes on when the person says so. */
  | { readonly kind: 'limit' }
  /** The person wants posts to which they can add something, and nothing says what that is. */
  | { readonly kind: 'unknown' }
  /** No post is in view that was not read already. */
  | { readonly kind: 'nothing' }
  | { readonly kind: 'failed'; readonly says: string };

/** The recommendations for the page in front. */
export interface AdviceState {
  readonly site: string;
  readonly reading: boolean;
  readonly problem: AdviceProblem | null;
  /** What was recommended for the posts on this page, the most important first. */
  readonly cards: readonly AdviceCard[];
  /** How many more there are for posts of this page that are not in its list any more. */
  readonly elsewhere: number;
  /** The person put the cards away for now. */
  readonly hidden: boolean;
  /** How many posts were read on this page. */
  readonly read: number;
  /** How many were left out, because they were written in a language that the person does not have. */
  readonly foreign: number;
  /** Whether it goes on by itself as the person scrolls. */
  readonly follows: boolean;
  readonly model: { readonly label: string; readonly local: boolean } | null;
  /** Whether that model may look through the notebook and what the person browsed. */
  readonly knows: boolean;
}

/** The same in short, for the button of a tab. */
export interface AdviceBrief {
  readonly reading: boolean;
  readonly count: number;
}

/** A post that AI set aside for later. It is in a list of its own, and not in the notebook. */
export interface SetAside {
  readonly id: number;
  readonly site: string;
  readonly kind: EntryKind;
  readonly fields: EntryFields;
  /** The page it was on. */
  readonly page: string;
  readonly reason: string;
  readonly at: number;
}

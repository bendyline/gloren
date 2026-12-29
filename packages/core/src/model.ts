import { z } from 'zod';
import { type InternalPage, SEARCH_ENGINES, type SearchEngineId } from './address.ts';
import { ADVICE_GOALS, type AdviceBrief, LONGEST_PART, PROMPT_PARTS } from './advice.ts';
import type { PageList } from './ai.ts';
import type { ChangeCounts, EntryKind, FieldChange, KeptEntry } from './entries.ts';
import type { TabNotice } from './notice.ts';

/** How far a page is. Electron reports steps of a load, not a share of it. */
export type LoadStep = 'idle' | 'waiting' | 'receiving' | 'rendering';

export type Security =
  | 'internal'
  /** Nothing has loaded from this address, so nothing is known about the connection. */
  | 'unknown'
  | 'secure'
  | 'insecure'
  /** The person went on past a certificate that does not check out. */
  | 'certificate-ignored';

export interface PageProblem {
  readonly kind: 'load' | 'certificate' | 'crashed' | 'refused';
  readonly url: string;
  /** Chromium's name for it, such as `ERR_NAME_NOT_RESOLVED`. */
  readonly code: string;
  /** Whether the person may go on anyway. */
  readonly canContinue: boolean;
}

/** Something a page wants that only the person can answer. Shown in a bar above that page. */
export type PageRequest =
  | {
      readonly kind: 'permission';
      readonly id: string;
      readonly origin: string;
      readonly permission: SitePermission;
    }
  | {
      readonly kind: 'sign-in';
      readonly id: string;
      readonly origin: string;
      readonly realm: string;
      readonly isProxy: boolean;
    }
  | {
      readonly kind: 'external';
      readonly id: string;
      readonly origin: string | null;
      readonly url: string;
    }
  | {
      readonly kind: 'popup';
      readonly id: string;
      readonly origin: string | null;
      readonly url: string;
    }
  | {
      /** The person liked something, and Gloren asks whether to keep that from now on. */
      readonly kind: 'likes';
      readonly id: string;
      readonly origin: string;
    };

/** What a site may be allowed to do, as the person sees it. */
export const SITE_PERMISSIONS = [
  'camera',
  'microphone',
  'location',
  'notifications',
  'clipboard',
  'midi',
  'storage-access',
  'idle-detection',
  'files',
  'local-network',
  'popups',
] as const;
export type SitePermission = (typeof SITE_PERMISSIONS)[number];
export type Decision = 'allow' | 'block';

export const PERMISSION_NAMES: Readonly<Record<SitePermission, string>> = {
  camera: 'Camera',
  microphone: 'Microphone',
  location: 'Location',
  notifications: 'Notifications',
  clipboard: 'Read the clipboard',
  midi: 'Music devices',
  'storage-access': 'Cookies inside other sites',
  'idle-detection': 'Know when you are away',
  files: 'Change files that you pick',
  'local-network': 'Devices on your network',
  popups: 'Pop-up windows',
};

export const CONNECTION_NAMES: Readonly<Record<Security, string>> = {
  secure: 'The connection is encrypted',
  insecure: 'Not encrypted: others can read and change this page',
  'certificate-ignored': 'The certificate of this site is not valid',
  unknown: 'Nothing has loaded from here',
  internal: '',
};

/** What the pane shows of a pinned tab: always the page that the person pinned, wherever they went on to. */
export interface PinState {
  readonly internal: InternalPage | null;
  readonly title: string;
  /** A `data:` URL. */
  readonly icon: string | null;
}

export interface TabState {
  readonly id: string;
  /** Set while a built-in page shows. The web page behind it, if any, stays. */
  readonly internal: InternalPage | null;
  readonly url: string;
  readonly title: string;
  /** A `data:` URL. */
  readonly icon: string | null;
  readonly load: LoadStep;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly security: Security;
  readonly problem: PageProblem | null;
  readonly requests: readonly PageRequest[];
  readonly audible: boolean;
  readonly muted: boolean;
  /** Null for a tab that is not pinned. Pinned ones come before all others. */
  readonly pin: PinState | null;
  /** Whether it shows the page that the person pinned, and not one that they went on to. */
  readonly atPin: boolean;
  /** Whether the person remembered this page, so that it is in their notebook. */
  readonly remembered: boolean;
  /** The one that matters most, if there is any. */
  readonly notice: TabNotice | null;
  /** What AI recommends there. Null for a page without posts that Gloren knows. */
  readonly advice: AdviceBrief | null;
  /** 1 is 100%. */
  readonly zoom: number;
}

export interface FindState {
  readonly text: string;
  readonly current: number;
  readonly total: number;
}

export interface WindowState {
  readonly kind: 'normal' | 'private' | 'popup';
  readonly platform: 'mac' | 'windows' | 'linux';
  readonly tabs: readonly TabState[];
  readonly activeId: string | null;
  /** The page asked for the whole screen, so the interface is hidden. */
  readonly pageFullScreen: boolean;
  readonly windowFullScreen: boolean;
  readonly find: FindState | null;
  readonly downloadsRunning: number;
}

export interface HistoryEntry {
  readonly url: string;
  readonly title: string;
  readonly icon: string | null;
  /** Milliseconds since 1970. */
  readonly visitedAt: number;
  readonly visits: number;
}

/** A page that the person remembered. */
export interface Bookmark {
  /** The id of its note, which may still have to be written. */
  readonly note: string;
  readonly url: string;
  readonly title: string;
  readonly icon: string | null;
  readonly createdAt: number;
}

export interface Suggestion {
  readonly kind: 'history' | 'bookmark' | 'open-tab';
  readonly url: string;
  readonly title: string;
  readonly icon: string | null;
  readonly tabId?: string;
}

export interface Download {
  readonly id: string;
  readonly name: string;
  readonly origin: string | null;
  readonly state: 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
  readonly receivedBytes: number;
  /** Zero when the server did not say. */
  readonly totalBytes: number;
  readonly startedAt: number;
}

export interface SiteDecision {
  readonly origin: string;
  readonly permission: SitePermission;
  readonly decision: Decision;
}

const engineIds = Object.keys(SEARCH_ENGINES) as [SearchEngineId, ...SearchEngineId[]];

export const SettingsSchema = z.strictObject({
  searchEngine: z.enum(engineIds),
  /** Open the tabs of last time when the browser starts. */
  restoreTabs: z.boolean(),
  /** The width of the tabs in pixels, also while they are collapsed to a toolbar. */
  paneWidth: z.number().int().min(100).max(1000),
  paneCollapsed: z.boolean(),
  /** The width of what is beside the page: the toolbox, or the notebook in its place. */
  toolboxWidth: z.number().int().min(100).max(1000),
  toolboxOpen: z.boolean(),
  notebookOpen: z.boolean(),
  /** Keep a version of each page the person visits, on this computer. */
  keepVersions: z.boolean(),
  versionsPerPage: z.number().int().min(1).max(1000),
  /** How much of the disk all versions may take together, in GB. */
  versionsDisk: z.number().int().min(1).max(1000),
  /** Show posts, jobs, links and so on as they looked on their page, and not as text. */
  entryPictures: z.boolean(),
  /** Have the tools in the toolbox that are for those who make pages. */
  developerTools: z.boolean(),
  /** What AI recommends posts for, and what the person wrote about themselves for that. */
  adviceGoal: z.enum(ADVICE_GOALS),
  adviceFocus: z.string().max(4_000),
  /** Whether AI may set posts aside in a list of its own. Null until the person was asked. */
  adviceSaves: z.boolean().nullable(),
  /** Leave out posts that were written in a language that the person does not have. */
  adviceOwnLanguages: z.boolean(),
  /** What the person wrote in place of Gloren's own words. */
  advicePrompts: z.partialRecord(z.enum(PROMPT_PARTS), z.string().min(1).max(LONGEST_PART)),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  searchEngine: 'duckduckgo',
  restoreTabs: true,
  paneWidth: 232,
  paneCollapsed: false,
  toolboxWidth: 340,
  toolboxOpen: false,
  notebookOpen: false,
  keepVersions: false,
  versionsPerPage: 50,
  versionsDisk: 5,
  entryPictures: false,
  developerTools: false,
  adviceGoal: 'standing',
  adviceFocus: '',
  adviceSaves: null,
  adviceOwnLanguages: true,
  advicePrompts: {},
};

export const CLEARABLE = ['history', 'cookies', 'cache', 'downloads', 'permissions'] as const;
export type Clearable = (typeof CLEARABLE)[number];

export interface AppInfo {
  readonly version: string;
  readonly chromium: string;
  readonly userAgent: string;
  readonly profileFolder: string;
  /** Those of the person, as the system has them, in plain codes such as `en`. */
  readonly languages: readonly string[];
}

/** The readable text of a page, for the AI panel. */
export interface PageText {
  readonly url: string;
  readonly title: string;
  readonly text: string;
  /** Where the next part starts, or null at the end. */
  readonly nextOffset: number | null;
  /** With the first part: what the page is a list of. Null where no rule fits. */
  readonly list: PageList | null;
}

/** What Gloren knows about the page in the active tab, for the toolbox. Null where it does not know. */
export interface PageInfo {
  readonly url: string;
  readonly description: string | null;
  readonly author: string | null;
  /** Milliseconds since 1970. */
  readonly publishedAt: number | null;
  /** As in `en-US`. */
  readonly language: string | null;
  /** Only for a page that is there to be read. */
  readonly words: number | null;
  /** Null in a private window, which keeps no history. */
  readonly visits: { readonly count: number; readonly firstAt: number } | null;
  readonly memoryBytes: number | null;
  readonly cookies: number;
  /** What the site keeps on this computer besides cookies. */
  readonly storedBytes: number | null;
  readonly decisions: readonly SiteDecision[];
}

/** What the person wants for one site, whatever it asks for itself. */
export type KeepRule = 'always' | 'never';

/** Whether what the person likes on a site goes into their notebook. */
export type LikesRule = 'likes' | 'no-likes';

/**
 * `advice`: AI recommends what to do with posts as the person scrolls. `advice-cloud`: posts of the
 * site may go to a model that does not run on this computer.
 */
export type AdviceRule = 'advice' | 'advice-cloud';

/** What the person decided once for all pages of a site. */
export const SITE_RULES = [
  ...(['always', 'never'] satisfies KeepRule[]),
  'signed-in',
  ...(['likes', 'no-likes'] satisfies LikesRule[]),
  ...(['advice', 'advice-cloud'] satisfies AdviceRule[]),
] as const;
export interface SiteRule {
  readonly origin: string;
  /** Versions always or never kept, checked with the person's sign-in, Likes kept or not, or advice. */
  readonly rule: (typeof SITE_RULES)[number];
}

/** Whether Gloren keeps versions of a page, and if not, why. */
export type Keeping =
  | 'yes'
  /** The person has not turned it on. */
  | 'off'
  | 'never'
  /** The site says that its pages may not be stored, as banks and mail do. */
  | 'site-asks'
  /** It has a field for a password or a card. */
  | 'secret'
  /** An error, a file, or a page without text. */
  | 'nothing';

/** A page as it was once. */
export interface PageVersion {
  readonly id: number;
  /** When it first looked like this, and when it last did. Milliseconds since 1970. */
  readonly at: number;
  readonly seenAt: number;
  /** Seen by the person, or by Gloren when it checked the page, as a stranger or with their sign-in. */
  readonly source: 'visit' | 'check' | 'signed-in-check';
  /** What is different from the version before from the same source. Null for the first. */
  readonly changed: ChangeCounts | null;
  /** Whether the page itself is still there to look at, and not only its text. */
  readonly hasCopy: boolean;
}

/** A line or an entry that is new, gone or changed. */
export interface ChangeItem {
  /** What it says in short, as plain text. */
  readonly text: string;
  /** Null for a line, and for an entry that Gloren forgot. */
  readonly entry: KeptEntry | null;
  /** What the entry says otherwise. Only for one that changed. */
  readonly fields: readonly FieldChange[];
}

/** The lines or entries themselves. Long lists are cut. */
export interface VersionChanges {
  readonly added: readonly ChangeItem[];
  readonly removed: readonly ChangeItem[];
  readonly changed: readonly ChangeItem[];
}

/** What a rule found on the page in the active tab. */
export interface PageEntries {
  readonly kind: EntryKind;
  /** How many there are now. */
  readonly count: number;
  /** There were some before, and the rule finds none now. The site may have changed. */
  readonly lost: boolean;
  /** A few that are there now, by when they were written, or else by when Gloren found them. */
  readonly latest: readonly KeptEntry[];
}

/** How large a picture of an entry should be: for the toolbox, or for a page of its own. */
export const PICTURE_SIZES = ['narrow', 'wide'] as const;
export type PictureSize = (typeof PICTURE_SIZES)[number];

export const CHECK_EVERY = [1, 6, 24, 168] as const;
export type CheckEvery = (typeof CHECK_EVERY)[number];

export type CheckProblem =
  /** No answer, or a broken connection. */
  | 'unreachable'
  | 'not-found'
  /** The server answered with an error, as it may to a visitor it takes for a robot. */
  | 'refused'
  | 'sign-in'
  /** The address leads to another page now. */
  | 'moved'
  /** Most of the text is missing. */
  | 'empty';

/** A page that Gloren looks at by itself, because the person asked. */
export interface PageWatch {
  readonly address: string;
  readonly title: string;
  /** In hours. */
  readonly every: CheckEvery;
  /** Whether to tell the person about a change. */
  readonly notify: boolean;
  /** Whether they allowed Gloren to check pages of this site with their sign-in. */
  readonly signedIn: boolean;
  readonly checkedAt: number | null;
  readonly changedAt: number | null;
  /** Why the last check brought nothing. */
  readonly problem: CheckProblem | null;
  readonly checking: boolean;
}

/** The versions of the page in the active tab, the latest first. */
export interface PageVersions {
  readonly address: string;
  readonly keeping: Keeping;
  readonly rule: KeepRule | null;
  readonly versions: readonly PageVersion[];
  readonly watch: PageWatch | null;
  /** Null where no rule fits, and until the page was read. */
  readonly entries: PageEntries | null;
}

/** What all versions and entries together take of the disk. */
export interface VersionsSize {
  readonly pages: number;
  readonly versions: number;
  readonly entries: number;
  readonly bytes: number;
}

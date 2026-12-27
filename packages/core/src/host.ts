import type {
  AiAccess,
  AiAccessKind,
  AiAnswer,
  ChangesFound,
  ChangesLookup,
  EntriesFound,
  EntryLookup,
  FoundNotes,
  NoteLookup,
  PageLookup,
  PagesFound,
} from './ai.ts';
import type { Command } from './commands.ts';
import type { Account, EntryQuery, KeptEntry } from './entries.ts';
import type {
  AppInfo,
  Bookmark,
  CheckEvery,
  Clearable,
  Decision,
  Download,
  HistoryEntry,
  KeepRule,
  PageInfo,
  PageText,
  PageVersions,
  PageWatch,
  PictureSize,
  Settings,
  SiteDecision,
  SitePermission,
  SiteRule,
  Suggestion,
  VersionChanges,
  VersionsSize,
  WindowState,
} from './model.ts';
import type {
  Note,
  NoteChanged,
  NoteChanges,
  NoteQuery,
  NotebookState,
  NotesFound,
  PageNote,
} from './notebook.ts';

export type RequestAnswer =
  | { readonly kind: 'allow' }
  | { readonly kind: 'block' }
  /** Close the bar without a decision. The page is told no, and may ask again. */
  | { readonly kind: 'dismiss' }
  | { readonly kind: 'credentials'; readonly username: string; readonly password: string };

export type DownloadAction = 'pause' | 'resume' | 'cancel' | 'open' | 'show' | 'forget';

/** The space the interface keeps for itself, in CSS pixels. The page gets the rest. */
export interface Insets {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

export type HostEvent =
  | { readonly kind: 'window'; readonly state: WindowState }
  | { readonly kind: 'downloads'; readonly downloads: readonly Download[] }
  /** The notebook, history, versions, a site's permissions or what AI may look up changed. */
  | { readonly kind: 'data' }
  | { readonly kind: 'focus-address' }
  | { readonly kind: 'open-find' }
  /** The person remembered the page in front, so show what they can do with that. */
  | { readonly kind: 'remembered' }
  | { readonly kind: 'toggle-toolbox' };

/**
 * All that the browser's own interface can ask of the app. Web pages have no
 * such door: they get no preload script and live in another session.
 */
export interface GlorenHost {
  getAppInfo(): Promise<AppInfo>;
  getWindow(): Promise<WindowState>;

  run(command: Command): Promise<void>;

  setInsets(insets: Insets): Promise<void>;
  /** Raise the interface above the page, for a list that hangs over it. */
  setOverlay(raised: boolean): Promise<void>;
  focusPage(): Promise<void>;

  newTab(): Promise<void>;
  closeTab(id: string): Promise<void>;
  activateTab(id: string): Promise<void>;
  /** Pinned tabs stay before the others, wherever the index would put them. */
  moveTab(id: string, index: number): Promise<void>;
  setPinned(id: string, pinned: boolean): Promise<void>;
  setMuted(id: string, muted: boolean): Promise<void>;

  /** Go where typed text leads, as from the address bar. */
  go(text: string, where: 'here' | 'new-tab'): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reload(): Promise<void>;
  stop(): Promise<void>;
  /** Go on past the certificate problem that the active tab shows. */
  continueAnyway(): Promise<void>;
  answerRequest(tabId: string, requestId: string, answer: RequestAnswer): Promise<void>;

  suggest(text: string): Promise<readonly Suggestion[]>;
  find(text: string, forward: boolean, again: boolean): Promise<void>;
  closeFind(): Promise<void>;

  /** Below a button that reaches from `left` to `right`. */
  showMainMenu(left: number, right: number, y: number): Promise<void>;
  showSiteMenu(x: number, y: number): Promise<void>;
  showTabMenu(id: string, x: number, y: number): Promise<void>;

  /** The pages in the notebook that the person remembered. */
  getBookmarks(): Promise<readonly Bookmark[]>;
  getHistory(search: string, before: number | null): Promise<readonly HistoryEntry[]>;
  removeHistory(url: string): Promise<void>;
  getFrequent(): Promise<readonly HistoryEntry[]>;
  getDownloads(): Promise<readonly Download[]>;
  actOnDownload(id: string, action: DownloadAction): Promise<void>;

  getSettings(): Promise<Settings>;
  changeSettings(changes: Partial<Settings>): Promise<Settings>;
  getDecisions(): Promise<readonly SiteDecision[]>;
  forgetDecision(origin: string, permission: SitePermission): Promise<void>;
  clearData(what: readonly Clearable[]): Promise<void>;

  /** Facts about the page in the active tab, or null when no web page shows. */
  getPageInfo(): Promise<PageInfo | null>;
  /** Decide what the site in the active tab may do. Null makes it ask again. */
  decide(permission: SitePermission, decision: Decision | null): Promise<void>;
  /** Delete what the site in the active tab keeps here, once the person agrees. */
  clearSite(): Promise<void>;

  /** The versions of the page in the active tab, or null when no web page shows or none may be kept. */
  getPageVersions(): Promise<PageVersions | null>;
  getVersionChanges(id: number): Promise<VersionChanges>;
  /** Show a page as it was, in a window of its own, without its scripts and without the network. */
  openVersion(id: number): Promise<void>;
  /** Whether to keep pages of the site in the active tab. Null leaves it to the site. */
  setKeepRule(rule: KeepRule | null): Promise<void>;
  /** Delete all versions of the page in the active tab. */
  forgetVersions(): Promise<void>;
  /** Look at the page in the active tab every so often. Null stops that. */
  watchPage(watch: { every: CheckEvery; notify: boolean } | null): Promise<void>;
  /**
   * Whether Gloren may use the person's sign-in when it checks pages of the site in the active tab.
   * They have to agree once more before it may.
   */
  setSignedInChecks(allowed: boolean): Promise<void>;
  /** What the person decided about versions and checks, for all sites. */
  getSiteRules(): Promise<readonly SiteRule[]>;
  forgetSiteRule(origin: string, rule: SiteRule['rule']): Promise<void>;
  /** Look at a watched page now. */
  checkPage(address: string): Promise<void>;
  getWatches(): Promise<readonly PageWatch[]>;
  stopWatching(address: string): Promise<void>;
  getVersionsSize(): Promise<VersionsSize>;
  /** The posts, jobs and links from pages that are kept, the latest find first. A hundred at a time. */
  getEntries(query: EntryQuery): Promise<readonly KeptEntry[]>;
  forgetEntry(id: number): Promise<void>;
  /** Who the person is on the sites where they were signed in, as far as Gloren knows them. */
  getAccounts(): Promise<readonly Account[]>;
  forgetAccount(site: string, name: string): Promise<void>;
  /**
   * An entry as it looked on its page, as a `data:` image. It is cut out of a version that has
   * it, of this one if possible. Null when no version with a copy does.
   */
  getEntryPicture(id: number, version: number | null, size: PictureSize): Promise<string | null>;
  /** Show the folder with all versions, which other programs can read. */
  showVersionsFolder(): Promise<void>;

  getNotebook(): Promise<NotebookState>;
  /** Fifty at a time. */
  findNotes(query: NoteQuery): Promise<NotesFound>;
  getNote(id: string): Promise<Note | null>;
  /** The note of the page in the active tab. Null when no page shows that could have one. */
  getPageNote(): Promise<PageNote | null>;
  /** Save the text of the page in the active tab, though so far only its link was kept. */
  savePageText(): Promise<void>;
  /** Begin a note of the person's own. Returns its id. */
  addNote(): Promise<string>;
  /** Written only when the file is still the one with this version. */
  changeNote(id: string, version: string, changes: NoteChanges): Promise<NoteChanged>;
  /** Move a note to the recycle bin. Asks first when the person wrote something in it. */
  removeNote(id: string): Promise<boolean>;
  /** A picture that a note names, as a `data:` image. Null when it is not in the notebook. */
  getNotePicture(id: string, name: string): Promise<string | null>;
  /** Show the file of a note, or without one the whole notebook, in the file manager. */
  showNoteFile(id: string | null): Promise<void>;
  /** Let the person choose another folder for the notebook. Returns where it is then. */
  moveNotebook(): Promise<NotebookState>;

  /** The text of the page in the active tab. Only ever because the person asked the assistant. */
  readPage(offset: number, length: number): Promise<PageText>;
  getAiAccess(): Promise<AiAccess>;
  /** Allow AI something, once the person agrees, or take it back. Returns what holds then. */
  allowAi(what: AiAccessKind, allowed: boolean): Promise<AiAccess>;
  /** Refused until the person allowed it, for the model that would get the answer. */
  findEntriesForAi(query: EntryLookup): Promise<AiAnswer<EntriesFound>>;
  findChangesForAi(query: ChangesLookup): Promise<AiAnswer<ChangesFound>>;
  searchPagesForAi(query: PageLookup): Promise<AiAnswer<PagesFound>>;
  searchNotebookForAi(query: NoteLookup): Promise<AiAnswer<FoundNotes>>;

  onEvent(listener: (event: HostEvent) => void): () => void;
}

export type HostMethod = Exclude<keyof GlorenHost, 'onEvent'>;

const METHODS = [
  'getAppInfo',
  'getWindow',
  'run',
  'setInsets',
  'setOverlay',
  'focusPage',
  'newTab',
  'closeTab',
  'activateTab',
  'moveTab',
  'setPinned',
  'setMuted',
  'go',
  'goBack',
  'goForward',
  'reload',
  'stop',
  'continueAnyway',
  'answerRequest',
  'suggest',
  'find',
  'closeFind',
  'showMainMenu',
  'showSiteMenu',
  'showTabMenu',
  'getBookmarks',
  'getHistory',
  'removeHistory',
  'getFrequent',
  'getDownloads',
  'actOnDownload',
  'getSettings',
  'changeSettings',
  'getDecisions',
  'forgetDecision',
  'clearData',
  'getPageInfo',
  'decide',
  'clearSite',
  'getPageVersions',
  'getVersionChanges',
  'openVersion',
  'setKeepRule',
  'forgetVersions',
  'watchPage',
  'setSignedInChecks',
  'getSiteRules',
  'forgetSiteRule',
  'checkPage',
  'getWatches',
  'stopWatching',
  'getVersionsSize',
  'getEntries',
  'forgetEntry',
  'getAccounts',
  'forgetAccount',
  'getEntryPicture',
  'showVersionsFolder',
  'getNotebook',
  'findNotes',
  'getNote',
  'getPageNote',
  'savePageText',
  'addNote',
  'changeNote',
  'removeNote',
  'getNotePicture',
  'showNoteFile',
  'moveNotebook',
  'readPage',
  'getAiAccess',
  'allowAi',
  'findEntriesForAi',
  'findChangesForAi',
  'searchPagesForAi',
  'searchNotebookForAi',
] as const satisfies readonly HostMethod[];

export const HOST_CHANNELS = Object.fromEntries(
  METHODS.map((method) => [method, `gloren:${method}`]),
) as Readonly<Record<HostMethod, string>>;

export const HOST_EVENT_CHANNEL = 'gloren:event';

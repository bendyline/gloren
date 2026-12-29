import { z } from 'zod';
import type { CARD_CHANNELS } from './advice.ts';
import { AI_ACCESS } from './ai.ts';
import { COMMANDS } from './commands.ts';
import { ENTRY_KIND_NAMES } from './entries.ts';
import { GO_WHERE, type HostMethod } from './host.ts';
import {
  CHECK_EVERY,
  CLEARABLE,
  PICTURE_SIZES,
  SITE_PERMISSIONS,
  SITE_RULES,
  SettingsSchema,
} from './model.ts';
import { NOTE_KINDS } from './notebook.ts';

const Id = z.string().min(1).max(64);
const Address = z.string().min(1).max(32_768);
const RowId = z.number().int().positive();
const Pixel = z.number().min(0).max(20_000);
const Time = z.number().int().min(-8.64e15).max(8.64e15);
const Skip = z.number().int().min(0).max(10_000_000);
/** The id of a file that Gloren did not make has its whole path in it. */
const NoteId = z.string().min(1).max(2_000);
/** An added folder, or one in it. */
const FolderId = z
  .string()
  .max(2_000)
  .regex(/^\/[^/]/);
const Tag = z.string().min(1).max(100);

const Somebody = z.union([z.literal('me'), z.strictObject({ name: z.string().min(1).max(256) })]);
const Changes = z.strictObject({
  page: Address.nullable(),
  since: Time.nullable(),
  until: Time.nullable(),
  skip: Skip,
});

const Answer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('allow') }),
  z.strictObject({ kind: z.literal('block') }),
  z.strictObject({ kind: z.literal('dismiss') }),
  z.strictObject({
    kind: z.literal('credentials'),
    username: z.string().max(1024),
    password: z.string().max(1024),
  }),
]);

/** What was pressed on a card. */
const Press = z.discriminatedUnion('do', [
  z.strictObject({
    do: z.enum([
      ...(['dismiss', 'unfold', 'fold', 'allow', 'refuse'] as const),
      ...(['draft', 'draft-with-note', 'find'] as const),
    ]),
  }),
  z.strictObject({ do: z.literal('note'), id: NoteId }),
  z.strictObject({ do: z.enum(['write', 'send', 'copy']), text: z.string().max(20_000) }),
]);
/** Of a post, or of a card in the corner. */
const CardId = z.string().min(1).max(200);

/** The exact arguments each call accepts. The app checks every call against these. */
export const HOST_REQUESTS = {
  getAppInfo: z.tuple([]),
  getWindow: z.tuple([]),
  run: z.tuple([z.enum(COMMANDS)]),
  setInsets: z.tuple([z.strictObject({ top: Pixel, left: Pixel, right: Pixel, bottom: Pixel })]),
  setOverlay: z.tuple([z.boolean()]),
  focusPage: z.tuple([]),
  newTab: z.tuple([]),
  closeTab: z.tuple([Id]),
  activateTab: z.tuple([Id]),
  moveTab: z.tuple([Id, z.number().int().min(0).max(10_000)]),
  setPinned: z.tuple([Id, z.boolean()]),
  goToPin: z.tuple([Id]),
  setMuted: z.tuple([Id, z.boolean()]),
  go: z.tuple([Address, z.enum(GO_WHERE)]),
  goBack: z.tuple([]),
  goForward: z.tuple([]),
  reload: z.tuple([]),
  stop: z.tuple([]),
  continueAnyway: z.tuple([]),
  answerRequest: z.tuple([Id, Id, Answer]),
  suggest: z.tuple([z.string().max(2048)]),
  find: z.tuple([z.string().max(1024), z.boolean(), z.boolean()]),
  closeFind: z.tuple([]),
  showMainMenu: z.tuple([Pixel, Pixel, Pixel]),
  showSiteMenu: z.tuple([Pixel, Pixel]),
  showTabMenu: z.tuple([Id, Pixel, Pixel]),
  getBookmarks: z.tuple([]),
  getHistory: z.tuple([z.string().max(1024), z.number().int().nullable()]),
  removeHistory: z.tuple([Address]),
  getFrequent: z.tuple([]),
  getDownloads: z.tuple([]),
  actOnDownload: z.tuple([Id, z.enum(['pause', 'resume', 'cancel', 'open', 'show', 'forget'])]),
  getSettings: z.tuple([]),
  changeSettings: z.tuple([SettingsSchema.partial()]),
  getDecisions: z.tuple([]),
  forgetDecision: z.tuple([z.string().min(1).max(2048), z.enum(SITE_PERMISSIONS)]),
  clearData: z.tuple([z.array(z.enum(CLEARABLE)).max(CLEARABLE.length)]),
  getPageInfo: z.tuple([]),
  decide: z.tuple([z.enum(SITE_PERMISSIONS), z.enum(['allow', 'block']).nullable()]),
  clearSite: z.tuple([]),
  getPageVersions: z.tuple([]),
  getVersionChanges: z.tuple([RowId]),
  openVersion: z.tuple([RowId]),
  setKeepRule: z.tuple([z.enum(['always', 'never']).nullable()]),
  forgetVersions: z.tuple([]),
  watchPage: z.tuple([
    z.strictObject({ every: z.literal(CHECK_EVERY), notify: z.boolean() }).nullable(),
  ]),
  setSignedInChecks: z.tuple([z.boolean()]),
  getSiteRules: z.tuple([]),
  forgetSiteRule: z.tuple([z.string().min(1).max(2048), z.enum(SITE_RULES)]),
  checkPage: z.tuple([Address]),
  getWatches: z.tuple([]),
  stopWatching: z.tuple([Address]),
  getVersionsSize: z.tuple([]),
  getEntries: z.tuple([
    z.strictObject({
      search: z.string().max(1024),
      kind: z.enum(ENTRY_KIND_NAMES).nullable(),
      before: RowId.nullable(),
    }),
  ]),
  forgetEntry: z.tuple([RowId]),
  getAccounts: z.tuple([]),
  forgetAccount: z.tuple([z.string().min(1).max(253), z.string().min(1).max(256)]),
  getEntryPicture: z.tuple([RowId, RowId.nullable(), z.enum(PICTURE_SIZES)]),
  showVersionsFolder: z.tuple([]),
  getNotebook: z.tuple([]),
  findNotes: z.tuple([
    z.strictObject({
      search: z.string().max(1024),
      kind: z.enum(NOTE_KINDS).nullable(),
      tag: Tag.nullable(),
      site: z.string().min(1).max(253).nullable(),
      person: NoteId.nullable(),
      folder: FolderId.nullable(),
      skip: Skip,
    }),
  ]),
  getNote: z.tuple([NoteId]),
  getPageNote: z.tuple([]),
  savePageText: z.tuple([]),
  addNote: z.tuple([FolderId.nullable()]),
  changeNote: z.tuple([
    NoteId,
    z.string().min(1).max(100),
    z.strictObject({
      title: z.string().max(500).optional(),
      ownText: z.string().max(2_000_000).optional(),
      tags: z.array(Tag).max(100).optional(),
    }),
  ]),
  removeNote: z.tuple([NoteId]),
  getProfilePage: z.tuple([NoteId]),
  getNotePicture: z.tuple([NoteId, z.string().min(1).max(2048)]),
  showNoteFile: z.tuple([NoteId.nullable()]),
  moveNotebook: z.tuple([]),
  addNoteFolder: z.tuple([]),
  removeNoteFolder: z.tuple([FolderId]),
  showNoteFolder: z.tuple([FolderId]),
  useInDrafts: z.tuple([FolderId.nullable(), z.boolean()]),
  useMeaning: z.tuple([z.boolean()]),
  readPage: z.tuple([z.number().int().min(0).max(50_000_000), z.number().int().min(1).max(80_000)]),
  getAiAccess: z.tuple([]),
  allowAi: z.tuple([z.enum(AI_ACCESS), z.boolean()]),
  findEntriesForAi: z.tuple([
    Changes.extend({
      words: z.string().max(1024),
      author: Somebody.nullable(),
      to: Somebody.nullable(),
      kind: z.enum(ENTRY_KIND_NAMES).nullable(),
      gone: z.boolean().nullable(),
    }),
  ]),
  findChangesForAi: z.tuple([Changes]),
  searchPagesForAi: z.tuple([Changes.extend({ words: z.string().min(1).max(1024) })]),
  searchNotebookForAi: z.tuple([
    Changes.extend({
      words: z.string().max(1024),
      kind: z.enum(NOTE_KINDS).nullable(),
      tag: Tag.nullable(),
      author: z.string().min(1).max(256).nullable(),
    }),
  ]),
  getAdvice: z.tuple([]),
  pressAdvice: z.tuple([CardId, Press]),
  showAdvice: z.tuple([z.boolean()]),
  followAdvice: z.tuple([z.boolean()]),
  getPrompts: z.tuple([]),
  getSetAside: z.tuple([]),
  removeSetAside: z.tuple([RowId]),
  keepSetAside: z.tuple([RowId]),
} satisfies Record<HostMethod, z.ZodType>;

/** The same for what the page of a card can call. */
export const CARD_REQUESTS = {
  ready: z.tuple([]),
  sized: z.tuple([z.number().min(0).max(10_000)]),
  press: z.tuple([Press]),
} satisfies Record<Exclude<keyof typeof CARD_CHANNELS, 'show'>, z.ZodType>;

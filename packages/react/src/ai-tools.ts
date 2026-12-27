import type { ChatTool } from '@bendyline/gezel-app-kit/react';
import {
  type Account,
  type AiAccessKind,
  BROWSED_TOOLS,
  type ChangesLookup,
  ENTRY_KINDS,
  ENTRY_KIND_NAMES,
  type EntryFields,
  type EntryKind,
  type FoundNote,
  type FoundPage,
  type GlorenHost,
  type KeptEntry,
  NOTE_KINDS,
  type NoteKind,
  type PageChange,
  type Who,
  changedOf,
  fieldType,
  isEntryKind,
  namedPage,
} from '@bendyline/gloren';

/** No part is longer, however much room a model has. */
const LONGEST = 40_000;
/** For the lines around what was found. */
const AROUND = 600;
const roomIn = (budget: number): number => Math.min(LONGEST, Math.max(500, budget - AROUND));

// What tools say

const cut = (text: string, longest: number): string =>
  text.length > longest ? `${text.slice(0, longest)}…` : text;

/** Text between marks that it cannot have in it itself. */
const marked = (mark: string, text: string): string =>
  `<${mark}>\n${text.replace(/<(?=\/?(?:page_text|pages|entries|changes|saved_text|own_words)>)/gi, '‹')}\n</${mark}>`;
/** What strangers wrote. */
const fromStrangers = (
  mark: 'page_text' | 'pages' | 'entries' | 'changes' | 'saved_text',
  text: string,
): string => marked(mark, text);

/** In the time of the person, as in `2026-12-24 09:12`. */
function minuteOf(at: number): string {
  const time = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [time.getFullYear(), two(time.getMonth() + 1), two(time.getDate())].join('-');
  return `${day} ${two(time.getHours())}:${two(time.getMinutes())}`;
}
const dayOf = (at: number): string => minuteOf(at).slice(0, 10);

/** What every message tells the model: when it is, and what is open. */
export function situation(
  page: { readonly title: string; readonly url: string } | null,
  now = new Date(),
): string {
  const weekday = now.toLocaleDateString('en', { weekday: 'long' });
  const open = page
    ? `Open page: ${JSON.stringify({ title: page.title, address: page.url })}`
    : 'No web page is open.';
  return `It is ${weekday}, ${minuteOf(now.getTime())}.\n${open}`;
}

/** An entry in one line. What Gloren knows about it is only there for one that it keeps. */
export function lineOf(
  kind: EntryKind,
  fields: EntryFields,
  kept?: Pick<KeptEntry, 'firstSeenAt' | 'goneAt' | 'own' | 'answers'>,
): string {
  const short = (value: unknown, longest = 600) =>
    cut(
      String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
      longest,
    );
  const said = (name: string) => short(fields[name]);
  const names = Object.keys(fields);
  /** As in `@mara (Mara, the person)`. */
  const somebody = (author: string, name: string, own = false) => {
    const more = [name, own && 'the person'].filter(Boolean).join(', ');
    return [author && `@${author}`, more && (author ? `(${more})` : more)]
      .filter(Boolean)
      .join(' ');
  };
  const who = somebody(said('author'), kind === 'post' ? said('name') : '', kept?.own);
  const answers = kept?.answers;
  const whom = somebody(short(answers?.author ?? fields.to), '', answers?.own);
  const what =
    kind === 'post'
      ? `${who}${whom && ` to ${whom}`}: ${said('text') || '(no text)'}`
      : ['title', 'company', 'team', 'place'].map(said).filter(Boolean).join(', ') +
        (who && ` by ${who}`);
  const counts = names
    .filter((one) => fieldType(kind, one) === 'count')
    .map((one) => `${fields[one]} ${one}`);
  const others = names
    .filter((one) => fieldType(kind, one) === 'url' && one !== 'url')
    .map((one) => `${one}: ${fields[one]}`);
  const parts = [
    typeof fields.at === 'number' ? minuteOf(fields.at) : '',
    what,
    answers?.words ? `in reply to ${JSON.stringify(short(answers.words, 200))}` : '',
    counts.join(', '),
    kept && fields.at === undefined ? `first seen ${dayOf(kept.firstSeenAt)}` : '',
    kept?.goneAt ? `gone since ${dayOf(kept.goneAt)}` : '',
    fields.url ? String(fields.url) : '',
    ...others,
  ];
  return `- ${parts.filter(Boolean).join(' | ')}`;
}

/** As many lines as there is room for. There is always one, so that the next call gets further. */
function fitting(lines: readonly string[], room: number): readonly string[] {
  let left = room;
  const count = lines.findIndex((line) => {
    left -= line.length + 1;
    return left < 0;
  });
  if (count === 0) return [cut(lines[0] ?? '', room)];
  return count < 0 ? lines : lines.slice(0, count);
}

/** A change with its lines. Each list gets its share of the room, and what others leave. */
function changeBlock(change: PageChange, room: number): string {
  const { address, title, at, before, source, counts } = change;
  const since = before ? `compared with ${minuteOf(before)}` : 'compared with the version before';
  const seen = source === 'visit' ? 'seen by the person' : 'seen by Gloren in a check';
  const block = [
    `## ${cut(title.replace(/\s+/g, ' '), 200)} | ${address}`,
    `${minuteOf(at)}, ${seen}, ${since}: ${changedOf(counts)}`,
  ];
  let left = room - block.join('\n').length;
  const lists = [
    { name: 'New', lines: change.added, count: counts.added },
    { name: 'Gone', lines: change.removed, count: counts.removed },
    { name: 'Changed', lines: change.changed, count: counts.changed },
  ].filter(({ lines }) => lines.length > 0);
  for (const [index, { name, lines, count }] of lists.entries()) {
    const shown = fitting(
      lines.map((line) => `- ${line.replace(/^[-*] /, '')}`),
      Math.max(0, Math.floor(left / (lists.length - index)) - 40),
    );
    const part = [`${name}:`, ...shown];
    if (shown.length < count) part.push(`(and ${count - shown.length} more)`);
    block.push(...part);
    left -= part.join('\n').length + 1;
  }
  return block.join('\n');
}

/** A page with what was found on it, and when it was there. */
function pageBlock({ title, address, texts }: FoundPage): string {
  const parts = texts.map(({ headings, text, from, seenAt, goneAt, source }) => {
    const who = source === 'visit' ? 'Seen by the person' : 'Seen by Gloren in a check';
    const [first, last] = [minuteOf(from), minuteOf(seenAt)];
    const when = first === last ? first : `first ${first}, last ${last}`;
    const gone = goneAt === null ? '' : ` Gone from this page since ${minuteOf(goneAt)}.`;
    const under = cut(headings.join(' > ').replace(/\s+/g, ' '), 200);
    return `${who}: ${when}.${gone}${under && ` Under: ${under}`}\n${text}`;
  });
  return [`## ${cut(title.replace(/\s+/g, ' '), 200)} | ${address}`, ...parts].join('\n\n');
}

/** A note: what the person did and wrote, and apart from that what others wrote. */
function noteBlock(note: FoundNote, number: number): string {
  const { kind, title, source, author, name, publishedAt, savedAt, tags, own, saved } = note;
  const line = (text: string) => cut(text.replace(/\s+/g, ' ').trim(), 300);
  const by = [author && `@${line(author)}`, name && line(name)].filter(Boolean).join(', ');
  const did = [
    `in the notebook since ${dayOf(savedAt)}`,
    note.rememberedAt && `remembered ${dayOf(note.rememberedAt)}`,
    note.likedAt && `liked ${dayOf(note.likedAt)}`,
    note.unlikedAt && `Like taken back ${dayOf(note.unlikedAt)}`,
    tags.length > 0 && `tags: ${tags.map(line).join(', ')}`,
  ].filter(Boolean);
  const isOwn = kind === 'note';
  const parts = [`## Note ${number}, ${isOwn ? 'of their own' : `a ${kind}`}`, did.join(' | ')];
  const words = [isOwn && line(title), ...own].filter(Boolean).join('\n…\n');
  if (words) parts.push('The person wrote:', marked('own_words', words));
  if (!isOwn || saved.length > 0) {
    const where = [
      line(title),
      by && `by ${by}`,
      publishedAt && minuteOf(publishedAt),
      source,
    ].filter(Boolean);
    parts.push(fromStrangers('saved_text', [where.join(' | '), ...saved].join('\n…\n')));
  }
  return parts.join('\n');
}

/** As many blocks as there is room for. There is always one, so that the next call gets further. */
function fittingBlocks(blocks: Iterable<string>, room: number): readonly string[] {
  const shown: string[] = [];
  let left = room;
  for (const block of blocks) {
    if (shown.length > 0 && block.length > left) break;
    shown.push(cut(block, room));
    left -= block.length + 2;
  }
  return shown;
}

// What a model may write in its calls. It gets an error that says how to do it.

type Args = Readonly<Record<string, unknown>>;
const textIn = (args: Args, name: string): string =>
  typeof args[name] === 'string' ? args[name].trim() : '';
const numberIn = (args: Args, name: string): number => {
  const value = Number(args[name] ?? 0);
  return value > 0 ? Math.min(Math.floor(value), 10_000_000) : 0;
};

function pageIn(args: Args): string | null {
  const text = textIn(args, 'page');
  if (!text) return null;
  const page = namedPage(text);
  if (!page) {
    throw new Error(
      `page has to be an address, such as example.com/jobs or example.com, and not a name. Call this again without page to look on all pages. If it has to be this one, ${BROWSED_TOOLS.search} finds its address by its name.`,
    );
  }
  return page;
}

/** A name, or the person. Somebody can be called `@me`, too. */
function whoIn(args: Args, name: 'author' | 'to'): Who | null {
  const text = textIn(args, name).slice(0, 200);
  if (/^(?:me|myself)$/i.test(text)) return 'me';
  const plain = text.replace(/^@/, '');
  return plain ? { name: plain } : null;
}

/** Who the person is, for a question about them. */
function personOf(accounts: readonly Account[]): string {
  if (accounts.length === 0) {
    return '"me" finds nothing yet: Gloren does not know the account of the person on any site. It learns it when they visit a site that it knows while they are signed in. Ask them for their name there, and look for that.';
  }
  const names = accounts.slice(0, 20).map(({ site, name }) => `@${name} on ${site}`);
  return `The person is ${names.join(', ')}.`;
}

function kindIn(args: Args): EntryKind | null {
  const text = textIn(args, 'kind');
  if (!text) return null;
  if (!isEntryKind(text)) throw new Error(`kind has to be one of ${ENTRY_KIND_NAMES.join(', ')}.`);
  return text;
}

function noteKindIn(args: Args): NoteKind | null {
  const text = textIn(args, 'kind');
  const kind = NOTE_KINDS.find((known) => known === text);
  if (text && !kind) throw new Error(`kind has to be one of ${NOTE_KINDS.join(', ')}.`);
  return kind ?? null;
}

/** Without a time, it is a day of the person, and the last day is a part of it. */
function timeIn(args: Args, name: 'since' | 'until'): number | null {
  const text = textIn(args, name);
  if (!text) return null;
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const at = new Date(isDay ? `${text}T00:00` : text);
  if (!/^\d{4}-\d{2}-\d{2}/.test(text) || Number.isNaN(at.getTime())) {
    throw new Error(`${name} has to be a date, such as 2026-12-24.`);
  }
  if (isDay && name === 'until') at.setDate(at.getDate() + 1);
  return at.getTime();
}

const lookupIn = (args: Args): ChangesLookup => ({
  page: pageIn(args),
  since: timeIn(args, 'since'),
  until: timeIn(args, 'until'),
  skip: numberIn(args, 'skip'),
});

const PLACE_AND_TIME = {
  page: {
    type: 'string',
    description:
      'Address of a page or a site, such as example.com/jobs or example.com. Leave it out for all pages.',
  },
  since: { type: 'string', description: 'First day, such as 2026-12-24.' },
  until: { type: 'string', description: 'Last day, such as 2026-12-31.' },
  skip: {
    type: 'integer',
    minimum: 0,
    description: 'How many to leave out, to go on where the last result ended.',
  },
} as const;

/** A tool whose errors reach the model as words. */
const tool = (
  definition: ChatTool['definition'],
  run: (args: Args, budget: number) => Promise<string | { text: string; isError: true }>,
): ChatTool => ({
  definition,
  async run(args, { budgetCharacters }) {
    try {
      const said = await run(args, budgetCharacters);
      return typeof said === 'string' ? { text: said } : said;
    } catch (error) {
      return { text: (error as Error).message, isError: true };
    }
  },
});

// The page in front

export const readPageTool = (host: Pick<GlorenHost, 'readPage'>): ChatTool =>
  tool(
    {
      name: 'read_page',
      description:
        'Read the web page in the active tab: the posts, jobs or links that it lists, where Gloren knows the site, and its text. Returns one part, and where the next one starts.',
      parameters: {
        type: 'object',
        properties: {
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Where to start. 0 is the beginning.',
          },
        },
      },
      core: true,
    },
    async (args, budget) => {
      const start = numberIn(args, 'offset');
      const room = roomIn(budget);
      const { url, title, text, nextOffset, list } = await host.readPage(start, room);
      const lines = list?.entries.map((fields) => lineOf(list.kind, fields)) ?? [];
      // They are in the text as well, so nothing is lost when there is no room for all.
      const shown = lines.length > 0 ? fitting(lines, Math.floor(room / 2)).join('\n') : '';
      const part = text.slice(0, room - shown.length);
      const next = part.length < text.length ? start + part.length : nextOffset;
      const parts = [
        `Title: ${title}\nAddress: ${url}`,
        next === null ? 'This is the end of the page.' : `Next part: offset ${next}.`,
      ];
      if (list && shown) {
        const count = shown.split('\n').length;
        const which = count < lines.length ? `The first ${count} of them` : 'All of them';
        parts.push(
          `\nThe page shows ${lines.length} ${ENTRY_KINDS[list.kind].many} now. ${which}:`,
          fromStrangers('entries', shown),
        );
      }
      return `${parts.join('\n')}\n\n${fromStrangers('page_text', part)}`;
    },
  );

// What was browsed

const REFUSALS: Readonly<Record<AiAccessKind, string>> = {
  browsed:
    'Nothing was looked up: the person has not allowed AI to look through their notebook and what they browsed. Say so in one sentence. There is a button to allow it under your answer.',
  cloud:
    'Nothing was looked up: the person has not allowed it for models that do not run on their computer, and you are one. Say so in one sentence. There is a button to allow it under your answer.',
};

const known = (keeping: boolean): string =>
  keeping
    ? 'Gloren only knows what was on pages that the person visited or had it check.'
    : 'Gloren keeps nothing of the pages that the person visits now. They can turn on versions of pages in its settings.';

/** How to get to the rest. */
const rest = (skip: number, shown: number, total: number): string =>
  skip + shown < total
    ? `These are ${skip + 1} to ${skip + shown}. For the next ones, set skip to ${skip + shown}.`
    : skip > 0
      ? 'These are the last ones.'
      : 'These are all.';

/** The tools for it. `onRefused` learns what the person would have to allow. */
export function browsedTools(
  host: Pick<
    GlorenHost,
    'searchPagesForAi' | 'findEntriesForAi' | 'findChangesForAi' | 'searchNotebookForAi'
  >,
  onRefused: (missing: AiAccessKind) => void,
): readonly ChatTool[] {
  const refuse = (missing: AiAccessKind) => {
    onRefused(missing);
    return { text: REFUSALS[missing], isError: true } as const;
  };
  return [
    tool(
      {
        name: BROWSED_TOOLS.notebook,
        description:
          "Search the notebook of the person: posts that they liked, pages that they chose to remember, what they wrote about them, and notes of their own. It has what they care about. Returns the notes that fit best, or without words the latest, with the person's own words apart from what others wrote.",
        parameters: {
          type: 'object',
          properties: {
            words: {
              type: 'string',
              description:
                'Words to look for. Not all have to be there, and only whole words are found, so add other forms and names of the same, such as "lamp lamps lantern". Leave it out for the latest notes.',
            },
            kind: { type: 'string', enum: NOTE_KINDS },
            tag: { type: 'string', description: 'Only notes to which the person gave this tag.' },
            ...PLACE_AND_TIME,
          },
        },
      },
      async (args, budget) => {
        const query = {
          ...lookupIn(args),
          words: textIn(args, 'words').slice(0, 1_000),
          kind: noteKindIn(args),
          tag: textIn(args, 'tag').replace(/^#/, '').slice(0, 100) || null,
        };
        const answer = await host.searchNotebookForAi(query);
        if (answer.kind === 'refused') return refuse(answer.missing);
        const { found, more, notes, waiting } = answer;
        const about = [
          `There ${notes === 1 ? 'is 1 note' : `are ${notes} notes`} in the whole notebook.`,
          waiting > 0 && `${waiting} files are not read yet, so ask again in a minute.`,
        ]
          .filter(Boolean)
          .join(' ');
        if (found.length === 0) {
          return query.skip > 0
            ? `There are no more. ${about}`
            : `No note fits. Other words may, or none, for the latest notes. ${BROWSED_TOOLS.search} looks through all pages that the person visited. ${about}`;
        }
        const blocks = fittingBlocks(
          found.map((note, index) => noteBlock(note, query.skip + index + 1)),
          roomIn(budget),
        );
        const last = query.skip + blocks.length;
        const next =
          more || blocks.length < found.length
            ? `For the next ones, set skip to ${last}.`
            : 'There are no more.';
        return `Notes ${query.skip + 1} to ${last}. ${next} ${about} Only what is in own_words is by the person. What is in saved_text was written by others.\n\n${blocks.join('\n\n')}`;
      },
    ),
    tool(
      {
        name: BROWSED_TOOLS.search,
        description:
          'Search the whole text of all pages that the person visited, also earlier and on pages that are not open. Returns the pages that fit best, with the text around the words and when it was seen.',
        parameters: {
          type: 'object',
          properties: {
            words: {
              type: 'string',
              description:
                'Words to look for, in the language of the pages. Not all have to be there, and only whole words are found, so add other forms and names of the same, such as "lamp lamps lantern".',
            },
            ...PLACE_AND_TIME,
          },
          required: ['words'],
        },
      },
      async (args, budget) => {
        const words = textIn(args, 'words').slice(0, 1_000);
        if (!words) throw new Error('words has to say what to look for.');
        const query = { ...lookupIn(args), words };
        const answer = await host.searchPagesForAi(query);
        if (answer.kind === 'refused') return refuse(answer.missing);
        const { found, more, pages, waiting, keeping } = answer;
        const about = [
          waiting > 0 && `${waiting} more pages are not searched yet, so ask again in a minute.`,
          known(keeping),
        ]
          .filter(Boolean)
          .join(' ');
        if (pages === 0) return `No page fits the address and the time. ${about}`;
        if (found.length === 0) {
          return query.skip > 0
            ? `There are no more. ${about}`
            : `None of these words was found on the ${pages} pages that were searched. Other words may be: other forms, or another language. ${about}`;
        }
        const blocks = fittingBlocks(found.map(pageBlock), roomIn(budget));
        const last = query.skip + blocks.length;
        const next =
          more || blocks.length < found.length
            ? `For the next ones, set skip to ${last}.`
            : 'There are no more.';
        return `The best of ${pages} pages, ${query.skip + 1} to ${last}. Later ones may have only some of the words. ${next} Links that begin with / are on the site of their page. ${about}\n\n${fromStrangers('pages', blocks.join('\n\n'))}`;
      },
    ),
    tool(
      {
        name: BROWSED_TOOLS.find,
        description:
          'List the posts, jobs and links on all pages that the person visited, also earlier and on pages that are not open, by author, by whom they answer, by kind, time or words. Returns the latest first, and how many there are in all.',
        parameters: {
          type: 'object',
          properties: {
            words: { type: 'string', description: 'Words that all have to be in it.' },
            author: {
              type: 'string',
              description: 'Who wrote it, such as electronjs. "me" for the person.',
            },
            to: {
              type: 'string',
              description:
                'Only replies, and to whom, such as electronjs. "me" for replies to the person.',
            },
            kind: { type: 'string', enum: ENTRY_KIND_NAMES },
            ...PLACE_AND_TIME,
            gone: {
              type: 'boolean',
              description: 'true for only those that are gone from their page, false for the rest.',
            },
          },
        },
      },
      async (args, budget) => {
        const query = {
          ...lookupIn(args),
          words: textIn(args, 'words'),
          author: whoIn(args, 'author'),
          to: whoIn(args, 'to'),
          kind: kindIn(args),
          gone: typeof args.gone === 'boolean' ? args.gone : null,
        };
        const found = await host.findEntriesForAi(query);
        if (found.kind === 'refused') return refuse(found.missing);
        const { total, entries, accounts, keeping } = found;
        const asksForPerson = query.author === 'me' || query.to === 'me';
        const about = [asksForPerson && personOf(accounts), known(keeping)]
          .filter(Boolean)
          .join(' ');
        if (entries.length === 0) {
          // A small model looks for the name of a site among the words.
          const hint = query.page
            ? ''
            : ` For one site, set page to its address. ${BROWSED_TOOLS.search} finds it by its name.`;
          return `${query.skip > 0 ? 'There are no more.' : `Nothing fits.${hint}`} ${about}`;
        }
        const lines = fitting(
          entries.map((entry) => lineOf(entry.kind, entry.fields, entry)),
          roomIn(budget),
        );
        return `${total} in all. ${rest(query.skip, lines.length, total)} ${about}\n\n${fromStrangers('entries', lines.join('\n'))}`;
      },
    ),
    tool(
      {
        name: BROWSED_TOOLS.changes,
        description:
          'What was new, gone or changed on pages that the person visited or had checked, each time they were seen again. The latest first.',
        parameters: { type: 'object', properties: PLACE_AND_TIME },
      },
      async (args, budget) => {
        const query = lookupIn(args);
        const found = await host.findChangesForAi(query);
        if (found.kind === 'refused') return refuse(found.missing);
        const { total, changes, pages, seenAt, keeping } = found;
        if (pages === 0 || seenAt === null) {
          return `No version of ${query.page ?? 'any page'} is kept, so there is nothing to compare. ${known(keeping)}`;
        }
        const seen = `${pages === 1 ? '1 page fits. It' : `${pages} pages fit. The last of them`} was seen last on ${minuteOf(seenAt)}.`;
        if (changes.length === 0) {
          return `${query.skip > 0 ? 'There are no more.' : 'No change was found in that time.'} ${seen} ${known(keeping)}`;
        }
        const room = roomIn(budget);
        const blocks = fittingBlocks(
          changes.map((change) => changeBlock(change, room)),
          room,
        );
        return `${total} in all. ${rest(query.skip, blocks.length, total)} ${seen} Links that begin with / are on the site of their page.\n\n${fromStrangers('changes', blocks.join('\n\n'))}`;
      },
    ),
  ];
}

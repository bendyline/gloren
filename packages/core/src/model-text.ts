/** How Gloren writes for a model what it found, so that this is the same wherever it does. */
import { type EntryFields, type EntryKind, type KeptEntry, fieldType } from './entries.ts';

export const cut = (text: string, longest: number): string =>
  text.length > longest ? `${text.slice(0, longest)}…` : text;

/** What is between marks. All but `own_words` and `own_posts` was written by strangers. */
const MODEL_MARKS = [
  'page_text',
  'pages',
  'entries',
  'changes',
  'saved_text',
  'own_words',
  'own_posts',
] as const;
const ANY_MARK = new RegExp(`<(?=/?(?:${MODEL_MARKS.join('|')})>)`, 'gi');

/** Text between marks that it cannot have in it itself. */
export const marked = (mark: (typeof MODEL_MARKS)[number], text: string): string =>
  `<${mark}>\n${text.replace(ANY_MARK, '‹')}\n</${mark}>`;

/** Whether a text has such a mark in it. Only somebody who wants to fool a model writes one. */
export const hasMark = (text: string): boolean => text.search(ANY_MARK) >= 0;

/** In the time of the person, as in `2026-12-24 09:12`. */
export function minuteInText(at: number): string {
  const time = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [time.getFullYear(), two(time.getMonth() + 1), two(time.getDate())].join('-');
  return `${day} ${two(time.getHours())}:${two(time.getMinutes())}`;
}
export const dayInText = (at: number): string => minuteInText(at).slice(0, 10);

/** An entry in one line. What Gloren knows about it is only there for one that it keeps. */
export function lineOf(
  kind: EntryKind,
  fields: EntryFields,
  kept?: Partial<Pick<KeptEntry, 'firstSeenAt' | 'goneAt' | 'own' | 'answers'>>,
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
  const where = kind === 'post' && said('group') ? ` in ${said('group')}` : '';
  const what =
    kind === 'post'
      ? `${who}${whom && ` to ${whom}`}${where}: ${[said('title'), said('text')].filter(Boolean).join(' | ') || '(no text)'}`
      : kind === 'answer'
        ? `AI of the search engine, asked for ${JSON.stringify(said('title'))}: ${short(fields.text, 2_000)}`
        : kind === 'result'
          ? `${[said('title'), said('name')].filter(Boolean).join(', ')}${said('text') && `: ${said('text')}`}`
          : ['title', 'company', 'team', 'place'].map(said).filter(Boolean).join(', ') +
            (who && ` by ${who}`);
  const counts = names
    .filter((one) => fieldType(kind, one) === 'count')
    .map((one) => `${fields[one]} ${one}`);
  const others = names
    .filter((one) => fieldType(kind, one) === 'url' && one !== 'url')
    .map((one) => `${one}: ${fields[one]}`);
  const parts = [
    typeof fields.at === 'number' ? minuteInText(fields.at) : '',
    what,
    answers?.words ? `in reply to ${JSON.stringify(short(answers.words, 200))}` : '',
    fields.quoted || fields.quotes
      ? `quoting ${somebody(said('quotes'), '') || 'somebody'}: ${JSON.stringify(short(fields.quoted, 300))}`
      : '',
    counts.join(', '),
    kept?.firstSeenAt && fields.at === undefined ? `first seen ${dayInText(kept.firstSeenAt)}` : '',
    kept?.goneAt ? `gone since ${dayInText(kept.goneAt)}` : '',
    fields.url ? String(fields.url) : '',
    ...others,
  ];
  return `- ${parts.filter(Boolean).join(' | ')}`;
}

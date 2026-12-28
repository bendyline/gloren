import type { EntryFields } from '@bendyline/gloren';

const words = (list: string): readonly string[] => list.split(/\s+/);

/** Small words that are in nearly every sentence. */
const ENGLISH: ReadonlySet<string> = new Set(
  words(
    `the and of to is that it was with for you are have not this but they from what how my your we
     which when if be by or its were his her our there their would could should been has had about
     into than then them these those who why where i'm it's don't can't i can will just because`,
  ),
);

/** The same of other languages, together. Which one it is does not matter. */
const OTHERS: ReadonlySet<string> = new Set(
  words(
    `der das und ist nicht ein eine einen ich mit auf für den dem von sich auch wir sie zu sind wie
     het een van niet ik dat voor maar ook zijn deze naar bij wordt geen wij jij
     le la les et est une un des du pas que je pour dans qui sur avec ce mais nous vous il elle au
     el los las en es por con para del se lo pero muy como más está su al hay mi
     di che è per non sono della ma gli anche questo mio nel più ho si
     os em não uma com você mas da na dos isso também eu ao foi
     och att det som på är jag inte ett av og jeg ikke er til vi har ska för
     nie się jest że od jak ale co tak je jsem ve bir bu için çok ama ne gibi daha
     ja ei että oli mutta kun hän niin yang dan itu dengan untuk tidak ini dari saya ada
     és az hogy nem egy volt meg csak și nu în este să và là của không có được cho tôi`,
  ).filter((word) => !ENGLISH.has(word)),
);

/**
 * Whether a text is English, by its small words. Null when it has none that tell, as in a list of
 * names. This is for a model that knows only English: of two German texts, it finds that they are
 * alike whatever they are about.
 */
export function isEnglish(text: string): boolean | null {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (letters === 0) return null;
  if (latin < letters * 0.7) return false;
  const [english, others] = [ENGLISH, OTHERS].map(
    (small) =>
      text
        .toLowerCase()
        .replaceAll('’', "'")
        .match(/[\p{Script=Latin}\p{M}']+/gu)
        ?.filter((word) => small.has(word)).length ?? 0,
  ) as [number, number];
  return english === 0 && others === 0 ? null : english >= others;
}

/** What stands for no language, for several, or for one that nobody could tell. */
const NO_LANGUAGE = /^(?:und|zxx|mul|mis|art|q[a-t][a-z])$/;

/** `zh` for `zh-Hant-TW`. Norwegian has a code for all of it, and one for each way to write it. */
function plainCode(code: string): string | null {
  const plain = new Intl.Locale(code).language;
  if (!plain || NO_LANGUAGE.test(plain)) return null;
  return plain === 'nb' || plain === 'nn' ? 'no' : plain;
}

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz'];
/** Those with three letters that a site may well name. */
const LONGER = ['ceb', 'ckb', 'fil', 'haw', 'hmn', 'yue'];

/** The code of each language, by its name in English. */
function codesByName(): ReadonlyMap<string, string> {
  const inEnglish = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });
  const codes = [...LETTERS.flatMap((one) => LETTERS.map((two) => one + two)), ...LONGER];
  return new Map(
    codes.flatMap((code) => {
      const name = inEnglish.of(code);
      const plain = plainCode(code);
      return name && plain ? [[wordsIn(name), plain] as const] : [];
    }),
  );
}
let names: ReadonlyMap<string, string> | null = null;

const wordsIn = (said: string): string =>
  ` ${said
    .toLowerCase()
    .replace(/[^\p{L}\p{M}]+/gu, ' ')
    .trim()} `;

/**
 * The plain code of a language, from any code of it or from a few words with its name in English, such
 * as `Simplified Chinese`. Null when it is none, or one that this does not know.
 */
export function languageCode(said: string): string | null {
  const code = said.trim().replaceAll('_', '-');
  if (/^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/i.test(code)) {
    try {
      return plainCode(code);
    } catch {
      return null;
    }
  }
  const words = wordsIn(said.slice(0, 80));
  names ??= codesByName();
  const found = [...names].flatMap(([name, code]) => {
    const at = words.indexOf(name);
    return at < 0 ? [] : [{ at, length: name.length, code }];
  });
  // The first one that it names, and of `Norwegian` and `Norwegian Nynorsk` the whole name.
  found.sort((a, b) => a.at - b.at || b.length - a.length);
  return found[0]?.code ?? null;
}

/** The languages of the person, from those of their system, such as `en-US`. */
export const ownLanguages = (system: readonly string[]): string[] => [
  ...new Set(system.flatMap((one) => languageCode(one) ?? [])),
];

/**
 * Whether somebody wrote this in a language that is none of these, as far as the site says so. A
 * translation counts as what it was. Without any languages, nothing is foreign.
 */
export function isForeign(
  { language, translated, text }: EntryFields,
  own: readonly string[],
): boolean {
  const has = (code: string | number) => own.includes(String(code));
  if (own.length === 0) return false;
  if (translated !== undefined) return !has(translated);
  if (language === undefined || has(language)) return false;
  // X took an English headline for Tagalog.
  return !(has('en') && isEnglish(String(text ?? '')) === true);
}

import { describe, expect, it } from 'vitest';
import { isEnglish, isForeign, languageCode, ownLanguages } from './language.ts';

describe('isEnglish', () => {
  it.each([
    'My loaf came out like a brick again. What am I doing wrong?',
    'I kept a diary of my nights, and the pattern was embarrassing.',
    'Six nights in Lisbon. We took the metro from the airport to the Alfama.',
    'Don’t water the leaves',
  ])('knows English: %s', (text) => expect(isEnglish(text)).toBe(true));

  it.each([
    'Mein Brot ist wieder hart wie ein Stein.',
    'Drei Tage in Lissabon, und was darf man nicht verpassen?',
    'Het brood is weer zo hard als een steen.',
    'Mon pain est encore dur comme une pierre.',
    'El pan salió duro como una piedra, y no sé por qué.',
    'Il pane è di nuovo duro come una pietra.',
    'O pão ficou duro como uma pedra e não sei por quê.',
    'Brödet är hårt som en sten igen, och jag vet inte varför.',
    'Chleb znowu jest twardy jak kamień i nie wiem dlaczego.',
    'Ekmek yine taş gibi sert, ama neden bilmiyorum.',
    'Leipä on taas kova kuin kivi, ja en tiedä miksi se on niin.',
    'Rotinya keras lagi, dan saya tidak tahu kenapa.',
    'Хлеб снова твёрдый как камень.',
    'またパンが石のように硬い。',
    '빵이 또 돌처럼 딱딱해요.',
    'الخبز قاس مثل الحجر مرة أخرى',
  ])('knows that this is something else: %s', (text) => expect(isEnglish(text)).toBe(false));

  it.each(['lamp', 'Fresnel lens', 'Sauerteig', '', '2026-12-24', '🙂'])(
    'does not know what it cannot tell: %s',
    (text) => expect(isEnglish(text)).toBeNull(),
  );
});

describe('languageCode', () => {
  it.each([
    ['zh', 'zh'],
    ['zh-Hant-TW', 'zh'],
    ['pt_BR', 'pt'],
    ['nb-NO', 'no'],
    // What X still says for Hebrew and Indonesian.
    ['iw', 'he'],
    ['in', 'id'],
    ['Chinese', 'zh'],
    ['Simplified Chinese', 'zh'],
    ['Haitian Creole', 'ht'],
    ['Norwegian Nynorsk', 'no'],
    // With what stands beside it.
    ['Chinese\nShow original', 'zh'],
    ['Spanish. Also in English', 'es'],
  ])('knows %j', (said, code) => expect(languageCode(said)).toBe(code));

  it.each(['', 'und', 'zxx', 'qme', 'C', 'Show original', 'Klingon', '-', '中文'])(
    'knows none in %j',
    (said) => expect(languageCode(said)).toBeNull(),
  );
});

describe('a post in a foreign language', () => {
  const own = ownLanguages(['en-US', 'en-GB', 'de-DE', 'C']);
  const text = 'The tide comes in at six, and I am late.';

  it('is told by what the site says', () => {
    expect(own).toEqual(['en', 'de']);
    expect(isForeign({ text: '灯塔', language: 'zh' }, own)).toBe(true);
    expect(isForeign({ text: 'Die Flut', language: 'de' }, own)).toBe(false);
    expect(isForeign({ text: '灯塔' }, own)).toBe(false);
  });

  it('is also one that the site translated, whatever it says about the text', () => {
    for (const language of ['en', 'zh']) {
      expect(isForeign({ text, language, translated: 'zh' }, own)).toBe(true);
    }
    expect(isForeign({ text, translated: 'zh' }, own)).toBe(true);
    expect(isForeign({ text, language: 'en', translated: 'de' }, own)).toBe(false);
  });

  it('is none where the text is plainly English, and the site is wrong', () => {
    expect(isForeign({ text, language: 'fil' }, own)).toBe(false);
    expect(isForeign({ text, language: 'fil' }, ['de'])).toBe(true);
  });

  it('is none while nobody knows the languages of the person', () => {
    expect(isForeign({ text: '灯塔', language: 'zh', translated: 'zh' }, [])).toBe(false);
  });
});

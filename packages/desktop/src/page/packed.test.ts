import { describe, expect, it } from 'vitest';
import { numberIn, textIn } from './packed.ts';

const packed = (...bytes: number[]) => btoa(String.fromCharCode(...bytes));

describe('what a site packs into its page', () => {
  it('is a text behind a few letters', () => {
    expect(textIn(`a1${packed(0x68, 0x69)}`, 'a1')).toBe('hi');
    expect(textIn('b1aGk', 'a1')).toBeNull();
    expect(textIn('a1~', 'a1')).toBeNull();
    // Not a text at all.
    expect(textIn(packed(0xff, 0xfe), '')).toBeNull();
  });

  it('is a number in a message, at a path of fields', () => {
    // As LinkedIn names its posts. The numbers are made up.
    expect(numberIn('CgsI2IDM7ufVjZLNAQ', '1.1')).toBe('7391000000000000044');
    expect(numberIn('EgsIrIDM7ufVjZLNAQ', '2.1')).toBe('7391000000000000022');
    // The other field is not there.
    expect(numberIn('EgsIrIDM7ufVjZLNAQ', '1.1')).toBeNull();
    expect(numberIn('EgsIrIDM7ufVjZLNAQ', '2')).toBeNull();
    expect(numberIn('EgsIrIDM7ufVjZLNAQ', '2.1.1')).toBeNull();
    expect(numberIn(packed(0x08, 0x03), '1')).toBe('-2');
    // What comes before it is passed over: numbers of 8 and of 4 bytes, and a text.
    const before = [0x11, 1, 2, 3, 4, 5, 6, 7, 8, 0x1d, 1, 2, 3, 4, 0x22, 2, 0x68, 0x69];
    expect(numberIn(packed(...before, 0x08, 0x54), '1')).toBe('42');
  });

  it('is nothing where the bytes are no message', () => {
    const wrong = {
      'no base64': '~~~~',
      'a length beyond the end': packed(0x0a, 0x0b, 0x08),
      'no field 0': packed(0x00, 0x01),
      'an unknown type': packed(0x0b, 0x01),
      'a number without an end': packed(0x08, 0x80, 0x80),
      'a number that is too long': packed(0x08, ...Array.from({ length: 11 }, () => 0x80), 0x01),
    };
    for (const [why, value] of Object.entries(wrong)) {
      expect(numberIn(value, '1'), why).toBeNull();
      expect(numberIn(value, '1.1'), why).toBeNull();
    }
    expect(numberIn('', '1')).toBeNull();
  });
});

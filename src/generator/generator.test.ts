import { describe, expect, it } from 'vitest';
import {
  AMBIGUOUS_ASCII,
  CHAR_CLASSES,
  CHAR_CLASS_ORDER,
  CONFUSABLE_EXCLUSIONS,
  GeneratorError,
  MAX_LENGTH,
  MIN_LENGTH,
  PRESETS,
  buildPool,
  choice,
  crackTime,
  estimateStrength,
  generatePassphrase,
  generatePassword,
  isSafeCodePoint,
  randomInt,
  shuffle,
  type GeneratorOptions,
} from './index';

const base: GeneratorOptions = {
  length: 20,
  classes: ['lower', 'upper', 'digits', 'symbols'],
  excludeConfusables: true,
  requireEachClass: true,
  exclude: '',
};

describe('randomInt', () => {
  it('stays in range', () => {
    for (const bound of [1, 2, 3, 7, 33, 256, 1000]) {
      for (let i = 0; i < 200; i++) {
        const value = randomInt(bound);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(bound);
      }
    }
  });

  it('rejects nonsense bounds', () => {
    expect(() => randomInt(0)).toThrow(RangeError);
    expect(() => randomInt(-3)).toThrow(RangeError);
    expect(() => randomInt(2.5)).toThrow(RangeError);
  });

  /**
   * The point of rejection sampling. With `x % 3` over a uint32 the first
   * bucket is favoured; this checks the buckets stay within a tolerance that a
   * biased implementation would still usually pass, so it is a smoke test
   * rather than a proof. The proof is in the construction.
   */
  it('distributes evenly enough to notice gross bias', () => {
    const bound = 7;
    const draws = 70_000;
    const counts = new Array<number>(bound).fill(0);
    for (let i = 0; i < draws; i++) counts[randomInt(bound)]++;
    const expected = draws / bound;
    for (const count of counts) {
      expect(Math.abs(count - expected) / expected).toBeLessThan(0.05);
    }
  });
});

describe('shuffle and choice', () => {
  it('preserves the multiset', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = shuffle([...items]);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(items);
  });

  it('eventually reaches every position', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) seen.add(shuffle([1, 2, 3]).join(''));
    expect(seen.size).toBe(6);
  });

  it('refuses an empty set', () => {
    expect(() => choice([])).toThrow(RangeError);
  });
});

describe('character sets', () => {
  it('contains only characters safe to store and display', () => {
    for (const id of CHAR_CLASS_ORDER) {
      const klass = CHAR_CLASSES.get(id)!;
      expect(klass.chars.length).toBeGreaterThan(0);
      for (const ch of klass.chars) {
        expect(isSafeCodePoint(ch), `${id}: U+${ch.codePointAt(0)!.toString(16)}`).toBe(true);
      }
    }
  });

  it('holds no duplicates inside a class', () => {
    for (const id of CHAR_CLASS_ORDER) {
      const chars = CHAR_CLASSES.get(id)!.chars;
      expect(new Set(chars).size).toBe(chars.length);
    }
  });

  it('splits astral characters into single code points', () => {
    const math = CHAR_CLASSES.get('mathAlpha')!.chars;
    for (const ch of math) {
      expect(Array.from(ch)).toHaveLength(1);
      expect(ch.length).toBe(2); // one code point, two UTF-16 units
      expect(ch.codePointAt(0)!).toBeGreaterThan(0xffff);
    }
  });

  it('rejects unsafe candidates', () => {
    expect(isSafeCodePoint('́')).toBe(false); // combining acute
    expect(isSafeCodePoint('​')).toBe(false); // zero width space
    expect(isSafeCodePoint('‮')).toBe(false); // right-to-left override
    expect(isSafeCodePoint(' ')).toBe(false);
    expect(isSafeCodePoint('\u0000')).toBe(false);
    expect(isSafeCodePoint('ab')).toBe(false);
    expect(isSafeCodePoint('é')).toBe(false); // not NFC-stable as one unit
    expect(isSafeCodePoint('é')).toBe(true);
    expect(isSafeCodePoint('𝔄')).toBe(true);
  });
});

describe('pool construction', () => {
  it('de-duplicates across classes, so the distribution stays uniform', () => {
    const pool = buildPool({ ...base, classes: ['lower', 'upper', 'digits', 'symbols', 'greek'] });
    expect(new Set(pool).size).toBe(pool.length);
  });

  it('drops ambiguous ASCII and homoglyphs when asked', () => {
    const pool = new Set(buildPool({ ...base, classes: ['lower', 'upper', 'digits'] }));
    for (const ch of AMBIGUOUS_ASCII) expect(pool.has(ch)).toBe(false);

    const wide = new Set(
      buildPool({ ...base, classes: ['lower', 'upper', 'greek', 'cyrillic'] }),
    );
    for (const ch of CONFUSABLE_EXCLUSIONS) expect(wide.has(ch)).toBe(false);
  });

  it('keeps them when not asked', () => {
    const pool = new Set(
      buildPool({ ...base, classes: ['lower', 'upper', 'digits'], excludeConfusables: false }),
    );
    expect(pool.has('0')).toBe(true);
    expect(pool.has('l')).toBe(true);
  });

  it('honours user exclusions', () => {
    const pool = new Set(buildPool({ ...base, exclude: 'abc!' }));
    for (const ch of 'abc!') expect(pool.has(ch)).toBe(false);
  });
});

describe('generatePassword', () => {
  it('produces the requested number of code points', () => {
    for (const length of [4, 12, 20, 64]) {
      const result = generatePassword({ ...base, length });
      expect(result.codePoints).toBe(length);
      expect(Array.from(result.password)).toHaveLength(length);
    }
  });

  it('measures astral passwords in three different units', () => {
    const result = generatePassword({ ...PRESETS.astral, length: 14 });
    expect(result.codePoints).toBe(14);
    // Every astral character costs two UTF-16 units and four UTF-8 bytes.
    expect(result.utf16Units).toBeGreaterThan(result.codePoints);
    expect(result.utf8Bytes).toBeGreaterThan(result.codePoints);
  });

  it('is NFC-stable, so normalisation elsewhere cannot change it', () => {
    for (const preset of Object.values(PRESETS)) {
      for (let i = 0; i < 20; i++) {
        const { password } = generatePassword(preset);
        expect(password.normalize('NFC')).toBe(password);
      }
    }
  });

  it('survives a UTF-8 round trip byte for byte', () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (const preset of Object.values(PRESETS)) {
      const { password } = generatePassword(preset);
      expect(decoder.decode(encoder.encode(password))).toBe(password);
    }
  });

  it('includes one character from every class when required', () => {
    const options: GeneratorOptions = {
      ...base,
      length: 24,
      classes: ['lower', 'upper', 'digits', 'symbols', 'greek', 'cyrillic'],
      requireEachClass: true,
    };
    for (let i = 0; i < 40; i++) {
      const chars = new Set(Array.from(generatePassword(options).password));
      for (const id of options.classes) {
        const allowed = new Set(
          CHAR_CLASSES.get(id)!.chars.filter((ch) => !CONFUSABLE_EXCLUSIONS.has(ch)),
        );
        expect([...chars].some((ch) => allowed.has(ch)), `missing ${id}`).toBe(true);
      }
    }
  });

  it('does not place the required characters in a predictable order', () => {
    const options: GeneratorOptions = {
      ...base,
      length: 8,
      classes: ['lower', 'digits'],
      requireEachClass: true,
    };
    const firstIsDigit = new Set<boolean>();
    for (let i = 0; i < 100; i++) {
      firstIsDigit.add(/[0-9]/.test(Array.from(generatePassword(options).password)[0]));
    }
    expect(firstIsDigit.size).toBe(2);
  });

  it('reports entropy as length times log2(pool)', () => {
    const options = { ...base, length: 20 };
    const result = generatePassword(options);
    expect(result.poolSize).toBe(buildPool(options).length);
    expect(result.entropyBits).toBeCloseTo(20 * Math.log2(result.poolSize), 6);
  });

  it('draws from the whole pool over enough samples', () => {
    const options: GeneratorOptions = {
      ...base,
      length: 40,
      classes: ['digits'],
      excludeConfusables: false,
      requireEachClass: false,
    };
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      for (const ch of generatePassword(options).password) seen.add(ch);
    }
    expect(seen.size).toBe(10);
  });

  it('never repeats a password', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(generatePassword(base).password);
    expect(seen.size).toBe(500);
  });

  it('warns about what it has produced', () => {
    const ascii = generatePassword(PRESETS['ascii-safe']);
    expect(ascii.warnings).toHaveLength(0);

    const wide = generatePassword(PRESETS['unicode-wide']);
    expect(wide.warnings.join(' ')).toMatch(/outside ASCII/);

    const astral = generatePassword(PRESETS.astral);
    expect(astral.warnings.join(' ')).toMatch(/Basic Multilingual Plane/);

    const loose = generatePassword({ ...base, excludeConfusables: false });
    expect(loose.warnings.join(' ')).toMatch(/Confusable/);
  });

  it('refuses impossible requests', () => {
    expect(() => generatePassword({ ...base, length: MIN_LENGTH - 1 })).toThrow(GeneratorError);
    expect(() => generatePassword({ ...base, length: MAX_LENGTH + 1 })).toThrow(GeneratorError);
    expect(() => generatePassword({ ...base, length: 1.5 })).toThrow(GeneratorError);
    expect(() => generatePassword({ ...base, classes: [] })).toThrow(GeneratorError);
    expect(() =>
      generatePassword({ ...base, length: 4, classes: ['lower', 'upper', 'digits', 'symbols', 'greek'] }),
    ).toThrow(GeneratorError);
    expect(() =>
      generatePassword({ ...base, classes: ['digits'], exclude: '0123456789' }),
    ).toThrow(GeneratorError);
  });

  it('exposes presets that all generate', () => {
    for (const [id, preset] of Object.entries(PRESETS)) {
      const result = generatePassword(preset);
      expect(result.password.length, id).toBeGreaterThan(0);
      expect(result.entropyBits, id).toBeGreaterThan(64);
    }
  });
});

describe('generatePassphrase', () => {
  it('draws the requested number of words', () => {
    const words = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta'];
    const result = generatePassphrase(words, 5);
    expect(result.password.split('-')).toHaveLength(5);
    expect(result.entropyBits).toBeCloseTo(5 * Math.log2(8), 6);
  });

  it('refuses a degenerate list', () => {
    expect(() => generatePassphrase(['only'], 4)).toThrow(GeneratorError);
    expect(() => generatePassphrase(['a', 'b'], 1)).toThrow(GeneratorError);
  });
});

describe('estimateStrength', () => {
  it('orders passwords the way a person would expect', () => {
    const weak = estimateStrength('password');
    const medium = estimateStrength('Tr0ub4dor&3');
    const strong = estimateStrength(generatePassword({ ...base, length: 24 }).password);
    expect(weak.entropyBits).toBeLessThan(medium.entropyBits);
    expect(medium.entropyBits).toBeLessThan(strong.entropyBits);
    expect(strong.score).toBe(4);
  });

  it('penalises repetition and sequences', () => {
    expect(estimateStrength('aaaaaaaaaaaa').entropyBits).toBeLessThan(
      estimateStrength('qjxmvbzkfwpd').entropyBits,
    );
    const seq = estimateStrength('abcdefghijkl');
    expect(seq.notes.join(' ')).toMatch(/consecutive/);
  });

  it('credits non-ASCII alphabets', () => {
    expect(estimateStrength('αβγδεζηθικλμ').entropyBits).toBeGreaterThan(
      estimateStrength('abcdefghijkl').entropyBits,
    );
  });

  it('handles the empty string', () => {
    expect(estimateStrength('').score).toBe(0);
  });
});

describe('crackTime', () => {
  it('renders a human scale', () => {
    expect(crackTime(0)).toBe('instantly');
    expect(crackTime(20)).toMatch(/second/);
    expect(crackTime(30)).toMatch(/hour/);
    expect(crackTime(40)).toMatch(/month/);
    expect(crackTime(50)).toMatch(/years/);
    expect(crackTime(60)).toMatch(/millennia/);
    expect(crackTime(128)).toMatch(/e\+\d+ millennia/);
  });

  it('scales with the guess rate', () => {
    // A faster attacker shortens the estimate; the function does not pretend otherwise.
    expect(crackTime(60, 1e12)).not.toBe(crackTime(60, 1e5));
  });
});

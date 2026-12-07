/**
 * Password generation.
 */

import {
  CHAR_CLASSES,
  CONFUSABLE_EXCLUSIONS,
  isSafeCodePoint,
  type CharClassId,
} from './charsets';
import { choice, randomInt, shuffle } from './random';

export type GeneratorOptions = {
  /** Length in Unicode code points, not UTF-16 units. */
  length: number;
  classes: readonly CharClassId[];
  /** Drop ASCII lookalikes and cross-script homoglyphs. */
  excludeConfusables: boolean;
  /** Guarantee at least one character from each selected class. */
  requireEachClass: boolean;
  /** Extra characters to exclude, as typed by the user. */
  exclude: string;
};

export const PRESETS = {
  /** Works in every login form that has ever been written. */
  'ascii-safe': {
    length: 20,
    classes: ['lower', 'upper', 'digits', 'symbols'],
    excludeConfusables: true,
    requireEachClass: true,
    exclude: '',
  },
  /** The compromise: accented Latin only, typable on a physical keyboard. */
  extended: {
    length: 18,
    classes: ['lower', 'upper', 'digits', 'symbols', 'latinExtended'],
    excludeConfusables: true,
    requireEachClass: true,
    exclude: '',
  },
  /** Maximum entropy per character. Requires the on-screen keyboard. */
  'unicode-wide': {
    length: 16,
    classes: ['lower', 'upper', 'digits', 'symbols', 'latinExtended', 'greek', 'cyrillic', 'technical'],
    excludeConfusables: true,
    requireEachClass: false,
    exclude: '',
  },
  /** Deliberately hostile to software that mishandles surrogate pairs. */
  astral: {
    length: 14,
    classes: ['lower', 'digits', 'mathAlpha'],
    excludeConfusables: true,
    requireEachClass: true,
    exclude: '',
  },
} as const satisfies Record<string, GeneratorOptions>;

export type PresetId = keyof typeof PRESETS;

export const MIN_LENGTH = 4;
export const MAX_LENGTH = 256;

export class GeneratorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeneratorError';
  }
}

/** The usable characters of one class under the given options. */
export function classPool(id: CharClassId, options: GeneratorOptions): readonly string[] {
  const klass = CHAR_CLASSES.get(id);
  if (!klass) throw new GeneratorError(`Unknown character class: ${id}`);
  const userExcluded = new Set(Array.from(options.exclude));
  return klass.chars.filter(
    (ch) =>
      isSafeCodePoint(ch) &&
      !userExcluded.has(ch) &&
      !(options.excludeConfusables && CONFUSABLE_EXCLUSIONS.has(ch)),
  );
}

/** The combined, de-duplicated pool. Duplicates would skew the distribution. */
export function buildPool(options: GeneratorOptions): readonly string[] {
  const seen = new Set<string>();
  for (const id of options.classes) {
    for (const ch of classPool(id, options)) seen.add(ch);
  }
  return [...seen];
}

export type GeneratedPassword = {
  password: string;
  /** Exact Shannon entropy of the unconstrained draw: length * log2(poolSize). */
  entropyBits: number;
  poolSize: number;
  /** Code points, which is what `length` asked for. */
  codePoints: number;
  /** UTF-16 units: what a backend's `VARCHAR(n)` is likely to count. */
  utf16Units: number;
  /** UTF-8 bytes: what another backend's `VARCHAR(n)` is likely to count. */
  utf8Bytes: number;
  warnings: readonly string[];
};

function validate(options: GeneratorOptions): void {
  if (!Number.isInteger(options.length)) {
    throw new GeneratorError('Length must be a whole number.');
  }
  if (options.length < MIN_LENGTH || options.length > MAX_LENGTH) {
    throw new GeneratorError(`Length must be between ${MIN_LENGTH} and ${MAX_LENGTH}.`);
  }
  if (options.classes.length === 0) {
    throw new GeneratorError('Select at least one character class.');
  }
}

/** Practical hazards of the result, stated plainly rather than hidden. */
function warningsFor(password: string, options: GeneratorOptions, poolSize: number): string[] {
  const warnings: string[] = [];
  const chars = Array.from(password);

  if (chars.some((ch) => ch.codePointAt(0)! > 0x7f)) {
    warnings.push(
      'Contains characters outside ASCII. Some login forms reject them, and a few truncate them without saying so. Keep a recovery path.',
    );
  }
  if (chars.some((ch) => ch.codePointAt(0)! > 0xffff)) {
    warnings.push(
      'Contains characters outside the Basic Multilingual Plane. Software that counts UTF-16 units will measure this password as longer than it is.',
    );
  }
  if (!options.excludeConfusables) {
    warnings.push(
      'Confusable characters are allowed. You may not be able to read this password back from a screen.',
    );
  }
  if (options.requireEachClass && options.classes.length >= options.length) {
    warnings.push(
      'Length barely exceeds the number of required classes, which constrains the draw and costs entropy.',
    );
  }
  if (poolSize < 32) {
    warnings.push(`The pool is only ${poolSize} characters wide. Consider a longer password.`);
  }
  return warnings;
}

/**
 * Generate a password.
 *
 * With `requireEachClass`, one character is drawn from each selected class
 * first, the remainder is drawn from the full pool, and the whole sequence is
 * shuffled. This guarantees the composition rules that many sites impose, at
 * the cost of a small, known reduction in entropy: the reported figure is the
 * unconstrained upper bound, which is the honest way to present it.
 */
export function generatePassword(options: GeneratorOptions): GeneratedPassword {
  validate(options);

  const pool = buildPool(options);
  if (pool.length < 2) {
    throw new GeneratorError(
      'Fewer than two characters remain after exclusions. Widen the classes or remove exclusions.',
    );
  }

  const chars: string[] = [];

  if (options.requireEachClass) {
    const classPools = options.classes.map((id) => ({ id, chars: classPool(id, options) }));
    const usable = classPools.filter((c) => c.chars.length > 0);
    if (usable.length > options.length) {
      throw new GeneratorError(
        `Length ${options.length} cannot hold one character from each of ${usable.length} classes.`,
      );
    }
    for (const c of usable) chars.push(choice(c.chars));
  }

  while (chars.length < options.length) chars.push(choice(pool));
  shuffle(chars);

  const password = chars.join('');

  // Invariant, not an assumption: the result must survive normalisation.
  if (password.normalize('NFC') !== password) {
    throw new GeneratorError(
      'Internal error: generated password is not NFC-stable. Refusing to return it.',
    );
  }

  return {
    password,
    entropyBits: options.length * Math.log2(pool.length),
    poolSize: pool.length,
    codePoints: chars.length,
    utf16Units: password.length,
    utf8Bytes: new TextEncoder().encode(password).length,
    warnings: warningsFor(password, options, pool.length),
  };
}

/** A passphrase-shaped alternative: unbiased draws from a word list. */
export function generatePassphrase(
  words: readonly string[],
  count: number,
  separator = '-',
): GeneratedPassword {
  if (words.length < 2) throw new GeneratorError('Word list is too small.');
  if (count < 2) throw new GeneratorError('Use at least two words.');
  const picked: string[] = [];
  for (let i = 0; i < count; i++) picked.push(words[randomInt(words.length)]);
  const password = picked.join(separator);
  return {
    password,
    entropyBits: count * Math.log2(words.length),
    poolSize: words.length,
    codePoints: Array.from(password).length,
    utf16Units: password.length,
    utf8Bytes: new TextEncoder().encode(password).length,
    warnings: [],
  };
}

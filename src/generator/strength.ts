/**
 * Strength estimation for passwords this program did not generate.
 *
 * For a generated password the entropy is known exactly, because the process
 * that produced it is known exactly. For a password a person invented, every
 * number here is a guess, and a generous one: it measures the size of the
 * search space implied by the characters used, and a human choosing from that
 * space does not choose uniformly. Treat the result as a ceiling. The floor is
 * wherever the person's habits put it, and they rarely know where that is.
 */

export type Strength = {
  /** Upper bound in bits. Not a promise. */
  entropyBits: number;
  score: 0 | 1 | 2 | 3 | 4;
  label: 'very weak' | 'weak' | 'fair' | 'strong' | 'very strong';
  notes: readonly string[];
};

type Range = { test: RegExp; size: number };

const RANGES: readonly Range[] = [
  { test: /[a-z]/u, size: 26 },
  { test: /[A-Z]/u, size: 26 },
  { test: /[0-9]/u, size: 10 },
  { test: /[!-/:-@[-`{-~]/u, size: 32 },
  { test: /[ -ɏ]/u, size: 400 },
  { test: /[Ͱ-Ͽ]/u, size: 100 },
  { test: /[Ѐ-ӿ]/u, size: 150 },
  { test: /[ -⯿]/u, size: 600 },
  { test: /[\u{10000}-\u{1ffff}]/u, size: 1000 },
];

function alphabetSize(password: string): number {
  let size = 0;
  for (const range of RANGES) if (range.test.test(password)) size += range.size;
  return size;
}

/** Longest run of one repeated code point. */
function longestRun(chars: readonly string[]): number {
  let best = 0;
  let run = 0;
  let prev = '';
  for (const ch of chars) {
    run = ch === prev ? run + 1 : 1;
    prev = ch;
    if (run > best) best = run;
  }
  return best;
}

/** Longest ascending or descending run of consecutive code points. */
function longestSequence(chars: readonly string[]): number {
  let best = 0;
  let run = 1;
  let dir = 0;
  for (let i = 1; i < chars.length; i++) {
    const delta = chars[i].codePointAt(0)! - chars[i - 1].codePointAt(0)!;
    if (delta === dir && (delta === 1 || delta === -1)) {
      run++;
    } else if (delta === 1 || delta === -1) {
      dir = delta;
      run = 2;
    } else {
      dir = 0;
      run = 1;
    }
    if (run > best) best = run;
  }
  return best;
}

export function estimateStrength(password: string): Strength {
  const chars = Array.from(password);
  const notes: string[] = [];

  if (chars.length === 0) {
    return { entropyBits: 0, score: 0, label: 'very weak', notes: ['Empty.'] };
  }

  const size = Math.max(alphabetSize(password), 2);
  let bits = chars.length * Math.log2(size);

  const distinct = new Set(chars).size;
  if (distinct < chars.length) {
    // Repeated characters carry less than a full character's worth of choice.
    bits *= distinct / chars.length;
    notes.push(`Only ${distinct} distinct characters in ${chars.length}.`);
  }

  const run = longestRun(chars);
  if (run >= 3) {
    bits -= (run - 2) * Math.log2(size);
    notes.push(`A character repeats ${run} times in a row.`);
  }

  const seq = longestSequence(chars);
  if (seq >= 4) {
    bits -= (seq - 3) * Math.log2(size);
    notes.push(`Contains a run of ${seq} consecutive characters.`);
  }

  if (chars.length < 12) notes.push('Shorter than 12 characters.');

  bits = Math.max(0, bits);

  const score: Strength['score'] =
    bits < 28 ? 0 : bits < 44 ? 1 : bits < 64 ? 2 : bits < 90 ? 3 : 4;
  const label = (['very weak', 'weak', 'fair', 'strong', 'very strong'] as const)[score];

  return { entropyBits: bits, score, label, notes };
}

/**
 * Time to exhaust the space at a given guess rate. Offline attack against a
 * well-chosen KDF is slow; the default assumes 10^5 guesses per second, which
 * is roughly what a GPU manages against Argon2id at 64 MiB.
 */
export function crackTime(entropyBits: number, guessesPerSecond = 1e5): string {
  const seconds = Math.pow(2, entropyBits - 1) / guessesPerSecond;
  const units: readonly [number, string, string][] = [
    [1, 'second', 'seconds'],
    [60, 'minute', 'minutes'],
    [3600, 'hour', 'hours'],
    [86400, 'day', 'days'],
    [2_592_000, 'month', 'months'],
    [31_557_600, 'year', 'years'],
    [31_557_600_000, 'millennium', 'millennia'],
  ];
  if (seconds < 1) return 'instantly';
  let chosen = units[0];
  for (const unit of units) if (seconds >= unit[0]) chosen = unit;
  const value = seconds / chosen[0];
  const [, singular, plural] = chosen;
  if (value >= 1e6) return `${value.toExponential(1)} ${plural}`;
  const rounded = value < 10 ? value.toFixed(1) : Math.round(value).toLocaleString();
  return `${rounded} ${value === 1 ? singular : plural}`;
}

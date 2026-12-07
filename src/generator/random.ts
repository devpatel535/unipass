/**
 * Unbiased random selection.
 *
 * `crypto.getRandomValues(a)` then `a[i] % n` is the obvious way to pick from
 * a set of n, and it is wrong whenever n does not divide 2^32. The low-indexed
 * members of the set become slightly more likely than the rest. For a 56-item
 * pool the skew is small; it is also free to remove, and an advantage you
 * hand an attacker for nothing is the most expensive kind.
 */

/** Uniform integer in [0, bound). Rejection-sampled, so no modulo bias. */
export function randomInt(bound: number): number {
  if (!Number.isInteger(bound) || bound <= 0) {
    throw new RangeError(`bound must be a positive integer, got ${bound}`);
  }
  if (bound === 1) return 0;

  // Largest multiple of `bound` that fits in a uint32; draws above it are discarded.
  const limit = Math.floor(0x100000000 / bound) * bound;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % bound;
  }
}

/** Uniform choice from a non-empty array. */
export function choice<T>(items: readonly T[]): T {
  if (items.length === 0) throw new RangeError('cannot choose from an empty set');
  return items[randomInt(items.length)];
}

/** Fisher-Yates, in place, using unbiased draws. */
export function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

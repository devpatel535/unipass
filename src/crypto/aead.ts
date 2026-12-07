/**
 * Authenticated encryption: AES-256-GCM.
 *
 * GCM gives confidentiality and integrity together, so no separate HMAC pass
 * is needed over the ciphertext. A failed tag check is indistinguishable from
 * a wrong master password, which is the correct amount of information to leak.
 */

import { randomBytes, type AnyBytes, type Bytes } from './encoding';

export const IV_BYTES = 12;
export const TAG_BITS = 128;

/**
 * A single 256-bit key may encrypt at most this many messages under random
 * 96-bit IVs before collision probability exceeds ~2^-32. Reached in practice
 * only by a program with a bug, but the vault counts anyway and asks for a
 * rekey rather than discovering the limit silently.
 */
export const MAX_WRITES_PER_KEY = 2 ** 32;

export type Sealed = {
  iv: Bytes;
  /** Ciphertext with the 16-byte GCM tag appended, as WebCrypto returns it. */
  ciphertext: Bytes;
};

/** Encrypt `plaintext`, binding `aad` so it cannot be altered undetected. */
export async function seal(
  key: CryptoKey,
  plaintext: AnyBytes,
  aad: AnyBytes,
): Promise<Sealed> {
  const iv = randomBytes(IV_BYTES);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
      additionalData: aad as unknown as BufferSource,
      tagLength: TAG_BITS,
    },
    key,
    plaintext as unknown as BufferSource,
  );
  return { iv, ciphertext: new Uint8Array(ciphertext) };
}

export class DecryptionError extends Error {
  constructor() {
    // Deliberately uninformative: wrong password and tampered blob look alike.
    super('Could not decrypt: wrong master password, or the data has been altered.');
    this.name = 'DecryptionError';
  }
}

/** Decrypt, or throw DecryptionError. Never returns unauthenticated bytes. */
export async function open(
  key: CryptoKey,
  sealed: Sealed,
  aad: AnyBytes,
): Promise<Bytes> {
  try {
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: sealed.iv as unknown as BufferSource,
        additionalData: aad as unknown as BufferSource,
        tagLength: TAG_BITS,
      },
      key,
      sealed.ciphertext as unknown as BufferSource,
    );
    return new Uint8Array(plaintext);
  } catch {
    throw new DecryptionError();
  }
}

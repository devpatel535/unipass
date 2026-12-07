/**
 * The on-disk (and, in Phase 2, on-wire) form of a vault.
 *
 * The header is plaintext because the client must read the KDF parameters
 * before it can derive the key that would decrypt them. It is therefore bound
 * into the GCM associated data: an attacker who rewrites `iterations: 3` to
 * `iterations: 1` in the hope of a cheaper offline attack produces an envelope
 * that no longer opens at all.
 */

import { open, seal, type Sealed } from './aead';
import { fromBase64, toBase64, utf8, type AnyBytes, type Bytes } from './encoding';
import type { KdfParams } from './kdf';

export const ENVELOPE_FORMAT = 1;

export type SerializedKdf =
  | {
      algo: 'argon2id';
      memoryKiB: number;
      iterations: number;
      parallelism: number;
      salt: string;
    }
  | { algo: 'pbkdf2-sha256'; iterations: number; salt: string };

export type VaultEnvelope = {
  format: typeof ENVELOPE_FORMAT;
  cipher: 'AES-256-GCM';
  kdf: SerializedKdf;
  iv: string;
  ciphertext: string;
  createdAt: string;
  updatedAt: string;
  /** Encryptions performed under the current key; see MAX_WRITES_PER_KEY. */
  writes: number;
};

export function serializeKdf(params: KdfParams): SerializedKdf {
  return params.algo === 'argon2id'
    ? {
        algo: 'argon2id',
        memoryKiB: params.memoryKiB,
        iterations: params.iterations,
        parallelism: params.parallelism,
        salt: toBase64(params.salt),
      }
    : { algo: 'pbkdf2-sha256', iterations: params.iterations, salt: toBase64(params.salt) };
}

export function deserializeKdf(kdf: SerializedKdf): KdfParams {
  if (kdf.algo === 'argon2id') {
    return {
      algo: 'argon2id',
      memoryKiB: kdf.memoryKiB,
      iterations: kdf.iterations,
      parallelism: kdf.parallelism,
      salt: fromBase64(kdf.salt),
    };
  }
  if (kdf.algo === 'pbkdf2-sha256') {
    return { algo: 'pbkdf2-sha256', iterations: kdf.iterations, salt: fromBase64(kdf.salt) };
  }
  throw new Error(`Unsupported KDF: ${(kdf as { algo: string }).algo}`);
}

/**
 * Canonical header bytes used as GCM associated data.
 *
 * Built by hand, field by field, in a fixed order. `JSON.stringify` over an
 * object would work today and break the day a key is reordered, and a vault
 * that cannot be opened is indistinguishable from a vault that never existed.
 */
export function headerAad(format: number, cipher: string, kdf: SerializedKdf): Bytes {
  const parts: string[] = [`format=${format}`, `cipher=${cipher}`, `kdf.algo=${kdf.algo}`];
  if (kdf.algo === 'argon2id') {
    parts.push(
      `kdf.memoryKiB=${kdf.memoryKiB}`,
      `kdf.iterations=${kdf.iterations}`,
      `kdf.parallelism=${kdf.parallelism}`,
    );
  } else {
    parts.push(`kdf.iterations=${kdf.iterations}`);
  }
  parts.push(`kdf.salt=${kdf.salt}`);
  return utf8(parts.join('\n'));
}

/** Encrypt `plaintext` into a fresh envelope. */
export async function sealEnvelope(
  key: CryptoKey,
  kdfParams: KdfParams,
  plaintext: AnyBytes,
  previous?: Pick<VaultEnvelope, 'createdAt' | 'writes'>,
): Promise<VaultEnvelope> {
  const kdf = serializeKdf(kdfParams);
  const aad = headerAad(ENVELOPE_FORMAT, 'AES-256-GCM', kdf);
  const sealed = await seal(key, plaintext, aad);
  const now = new Date().toISOString();
  return {
    format: ENVELOPE_FORMAT,
    cipher: 'AES-256-GCM',
    kdf,
    iv: toBase64(sealed.iv),
    ciphertext: toBase64(sealed.ciphertext),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    writes: (previous?.writes ?? 0) + 1,
  };
}

export class UnsupportedEnvelopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedEnvelopeError';
  }
}

/** Decrypt an envelope, verifying its header along the way. */
export async function openEnvelope(
  key: CryptoKey,
  envelope: VaultEnvelope,
): Promise<Bytes> {
  if (envelope.format !== ENVELOPE_FORMAT) {
    throw new UnsupportedEnvelopeError(
      `This vault was written in format ${envelope.format}; this build understands ${ENVELOPE_FORMAT}.`,
    );
  }
  if (envelope.cipher !== 'AES-256-GCM') {
    throw new UnsupportedEnvelopeError(`Unsupported cipher: ${envelope.cipher}`);
  }
  const aad = headerAad(envelope.format, envelope.cipher, envelope.kdf);
  const sealed: Sealed = {
    iv: fromBase64(envelope.iv),
    ciphertext: fromBase64(envelope.ciphertext),
  };
  return open(key, sealed, aad);
}

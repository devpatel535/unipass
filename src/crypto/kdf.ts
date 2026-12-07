/**
 * Key derivation.
 *
 *   master password --(Argon2id, salt)--> MK (32B)
 *   MK --(HKDF-SHA256, info="unipass/v1/vek")--> VEK   : AES-256-GCM vault key
 *   MK --(HKDF-SHA256, info="unipass/v1/auth")--> AuthKey : reserved for Phase 2 sync
 *
 * The KDF parameters live in the vault header in plaintext. They are not
 * secrets; they are instructions to a future version of this program about how
 * the past was built. A vault created with weak parameters can therefore be
 * upgraded in place when the user next unlocks it.
 */

import { argon2id } from 'hash-wasm';
import { randomBytes, utf8, wipe, type Bytes } from './encoding';

export const SALT_BYTES = 16;
export const MASTER_KEY_BYTES = 32;

export type KdfParams =
  | {
      algo: 'argon2id';
      /** Memory cost in KiB. */
      memoryKiB: number;
      /** Time cost (passes). */
      iterations: number;
      parallelism: number;
      salt: Bytes;
    }
  | {
      algo: 'pbkdf2-sha256';
      iterations: number;
      salt: Bytes;
    };

/**
 * Defaults exceed the OWASP 2024 floor for Argon2id (19 MiB / t=2 / p=1).
 * 64 MiB costs roughly 0.3-0.8s on a 2020-era laptop and is tolerable on
 * mobile Safari, which caps WASM memory growth more aggressively than Chrome.
 */
export const DEFAULT_ARGON2_PARAMS = {
  memoryKiB: 65536,
  iterations: 3,
  parallelism: 1,
} as const;

/** Fallback for runtimes without usable WebAssembly. OWASP 2023 floor. */
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;

export function newArgon2Params(): KdfParams {
  return {
    algo: 'argon2id',
    ...DEFAULT_ARGON2_PARAMS,
    salt: randomBytes(SALT_BYTES),
  };
}

export function newPbkdf2Params(): KdfParams {
  return {
    algo: 'pbkdf2-sha256',
    iterations: DEFAULT_PBKDF2_ITERATIONS,
    salt: randomBytes(SALT_BYTES),
  };
}

/**
 * Normalise a master password before it becomes key material.
 *
 * This is not cosmetic. "é" typed on macOS arrives as U+0065 U+0301 (NFD);
 * the same keystroke on Windows arrives as U+00E9 (NFC). Those are different
 * byte strings, so they derive different keys, so a vault created on one
 * machine cannot be opened on the other. Normalising to NFC makes the two
 * agree. The cost is that two passwords which are canonically equivalent are
 * treated as one password -- an entropy loss measured in fractions of a bit,
 * paid once, in exchange for a vault that still opens tomorrow.
 *
 * Stored item passwords are NEVER normalised; those must survive byte-exact.
 */
export function normalizeMasterPassword(password: string): string {
  return password.normalize('NFC');
}

export type DerivedKeys = {
  /** AES-256-GCM key for the vault blob. Non-extractable. */
  vaultKey: CryptoKey;
  /** Raw key reserved for Phase 2 server authentication. */
  authKey: Bytes;
};

async function argon2MasterKey(
  password: string,
  params: Extract<KdfParams, { algo: 'argon2id' }>,
): Promise<Bytes> {
  const passwordBytes = utf8(password);
  try {
    const key = await argon2id({
      password: passwordBytes,
      salt: params.salt,
      parallelism: params.parallelism,
      iterations: params.iterations,
      memorySize: params.memoryKiB,
      hashLength: MASTER_KEY_BYTES,
      outputType: 'binary',
    });
    // Copied into a plain ArrayBuffer: WebCrypto will not take any other kind.
    return new Uint8Array(key);
  } finally {
    wipe(passwordBytes);
  }
}

async function pbkdf2MasterKey(
  password: string,
  params: Extract<KdfParams, { algo: 'pbkdf2-sha256' }>,
): Promise<Bytes> {
  const passwordBytes = utf8(password);
  try {
    const base = await crypto.subtle.importKey('raw', passwordBytes as BufferSource, 'PBKDF2', false, [
      'deriveBits',
    ]);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: params.salt as unknown as BufferSource,
        iterations: params.iterations,
      },
      base,
      MASTER_KEY_BYTES * 8,
    );
    return new Uint8Array(bits);
  } finally {
    wipe(passwordBytes);
  }
}

/** Expand the master key into one labelled subkey. */
async function hkdf(masterKey: Bytes, info: string, bytes: number): Promise<Bytes> {
  const base = await crypto.subtle.importKey('raw', masterKey as unknown as BufferSource, 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0) as unknown as BufferSource,
      info: utf8(info) as unknown as BufferSource,
    },
    base,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

/**
 * Run the full ladder. The returned vault key is non-extractable: it exists
 * inside the browser's crypto implementation and cannot be read back out by
 * script, which narrows what an injected script can steal to the plaintext it
 * can coax out one decryption at a time.
 */
export async function deriveKeys(password: string, params: KdfParams): Promise<DerivedKeys> {
  const normalized = normalizeMasterPassword(password);
  const masterKey =
    params.algo === 'argon2id'
      ? await argon2MasterKey(normalized, params)
      : await pbkdf2MasterKey(normalized, params);

  try {
    const vekBytes = await hkdf(masterKey, 'unipass/v1/vek', 32);
    try {
      const vaultKey = await crypto.subtle.importKey(
        'raw',
        vekBytes as unknown as BufferSource,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
      const authKey = await hkdf(masterKey, 'unipass/v1/auth', 32);
      return { vaultKey, authKey };
    } finally {
      wipe(vekBytes);
    }
  } finally {
    wipe(masterKey);
  }
}

/** The eight bytes of a valid, empty WebAssembly module: magic and version. */
const EMPTY_WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

let wasmUsable: boolean | undefined;

/**
 * Can Argon2id actually run here?
 *
 * Asking whether `WebAssembly` exists is not the same question. A Content
 * Security Policy without 'wasm-unsafe-eval' leaves the object in place and
 * refuses the compile, so the feature test passes and the KDF fails -- the
 * most expensive kind of wrong answer, because it looks like the right one.
 * This compiles an empty module and believes the result.
 */
export async function probeArgon2(): Promise<boolean> {
  if (wasmUsable !== undefined) return wasmUsable;
  try {
    if (typeof WebAssembly !== 'object') throw new Error('WebAssembly is absent');
    await WebAssembly.compile(EMPTY_WASM as unknown as BufferSource);
    wasmUsable = true;
  } catch {
    wasmUsable = false;
  }
  return wasmUsable;
}

/** The probe's cached answer, or undefined before it has run. */
export function argon2Status(): boolean | undefined {
  return wasmUsable;
}

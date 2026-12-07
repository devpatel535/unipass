/**
 * Byte/text/base64 conversions.
 *
 * Every conversion in this file is explicit about encoding. JavaScript strings
 * are UTF-16 code units; storage and KDF input are UTF-8 bytes. Conflating the
 * two is the single most common way a Unicode-aware vault corrupts itself.
 */

/**
 * Bytes backed by a plain ArrayBuffer.
 *
 * TypeScript 5.7 made `Uint8Array` generic over its backing buffer, and
 * WebCrypto accepts only the non-shared kind. Naming it once here keeps that
 * distinction visible instead of letting it surface as an inscrutable error at
 * every call site.
 */
export type Bytes = Uint8Array<ArrayBuffer>;

/** Any byte view, however it is backed. Used for inputs we only read. */
export type AnyBytes = Uint8Array<ArrayBufferLike>;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/** UTF-8 encode. Lone surrogates become U+FFFD, which is why we validate first. */
export function utf8(text: string): Bytes {
  return utf8Encoder.encode(text);
}

/** UTF-8 decode. Throws on malformed input rather than silently substituting. */
export function fromUtf8(bytes: AnyBytes): string {
  return utf8Decoder.decode(bytes);
}

/**
 * True if the string contains an unpaired surrogate. Such a string cannot
 * survive a UTF-8 round trip, so it must never reach the KDF or the vault.
 */
export function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Number of Unicode code points (not UTF-16 code units). */
export function codePointLength(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

const B64_CHUNK = 0x8000;

export function toBase64(bytes: AnyBytes): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Bytes {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Cryptographically secure random bytes.
 *
 * `getRandomValues` throws above 65,536 bytes per call, so large requests are
 * filled in chunks. A salt never reaches that size; a test asking for 200 KB
 * does, which is how this limit was found rather than assumed.
 */
const RANDOM_CHUNK = 65536;

export function randomBytes(length: number): Bytes {
  const out = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += RANDOM_CHUNK) {
    crypto.getRandomValues(out.subarray(offset, Math.min(offset + RANDOM_CHUNK, length)));
  }
  return out;
}

/** Comparison whose duration does not depend on where the arrays differ. */
export function timingSafeEqual(a: AnyBytes, b: AnyBytes): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Overwrite a buffer in place. Best effort: the GC may already have copied it. */
export function wipe(bytes: AnyBytes | undefined): void {
  if (bytes) bytes.fill(0);
}

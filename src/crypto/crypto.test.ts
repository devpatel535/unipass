import { describe, expect, it } from 'vitest';
import {
  DecryptionError,
  ENVELOPE_FORMAT,
  UnsupportedEnvelopeError,
  codePointLength,
  deriveKeys,
  deserializeKdf,
  fromBase64,
  fromUtf8,
  hasLoneSurrogate,
  headerAad,
  normalizeMasterPassword,
  open,
  openEnvelope,
  randomBytes,
  seal,
  sealEnvelope,
  serializeKdf,
  timingSafeEqual,
  toBase64,
  utf8,
  type KdfParams,
} from './index';

/** Cheap parameters: these tests exercise the ladder, not the work factor. */
const fastKdf = (salt = new Uint8Array(16).fill(7)): KdfParams => ({
  algo: 'argon2id',
  memoryKiB: 1024,
  iterations: 1,
  parallelism: 1,
  salt,
});

const fastPbkdf2 = (): KdfParams => ({
  algo: 'pbkdf2-sha256',
  iterations: 1000,
  salt: new Uint8Array(16).fill(9),
});

describe('encoding', () => {
  it('round-trips text across the planes', () => {
    const samples = [
      'plain ascii',
      'Grüße, Äpfel und Straße',
      'αβγδε ΖΗΘ',
      'привет мир',
      '𝔄𝕥𝔯𝔞𝔩 𝕡𝕝𝕒𝕟𝕖',
      '✓ ⌘ ⊕ ‡ №',
      '👁️‍🗨️ family 👨‍👩‍👧‍👦',
    ];
    for (const sample of samples) {
      expect(fromUtf8(utf8(sample))).toBe(sample);
      expect(fromBase64(toBase64(utf8(sample)))).toEqual(utf8(sample));
    }
  });

  it('counts code points, not UTF-16 units', () => {
    expect('𝔄'.length).toBe(2);
    expect(codePointLength('𝔄')).toBe(1);
    expect(codePointLength('a𝔄b')).toBe(3);
  });

  it('detects lone surrogates, which cannot survive UTF-8', () => {
    expect(hasLoneSurrogate('ok')).toBe(false);
    expect(hasLoneSurrogate('𝔄')).toBe(false);
    expect(hasLoneSurrogate('\ud83d')).toBe(true);
    expect(hasLoneSurrogate('\udc00')).toBe(true);
    expect(hasLoneSurrogate(`a\ud83dz`)).toBe(true);
    // The reason it matters: the round trip is lossy.
    expect(fromUtf8(utf8('\ud83d'))).not.toBe('\ud83d');
  });

  it('handles base64 for buffers larger than one chunk', () => {
    const bytes = randomBytes(200_000);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it('compares in constant time, correctly', () => {
    const a = new Uint8Array([1, 2, 3]);
    expect(timingSafeEqual(a, new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(a, new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(a, new Uint8Array([1, 2]))).toBe(false);
  });
});

describe('master password normalisation', () => {
  it('makes NFD and NFC spellings of one password agree', async () => {
    const nfc = 'Café-Zürich-Ω';
    const nfd = nfc.normalize('NFD');
    expect(nfd).not.toBe(nfc);

    const params = fastKdf();
    const a = await deriveKeys(nfc, params);
    const b = await deriveKeys(nfd, params);
    expect(timingSafeEqual(a.authKey, b.authKey)).toBe(true);
  });

  it('leaves an ASCII password untouched', () => {
    expect(normalizeMasterPassword('plain')).toBe('plain');
  });

  it('still distinguishes genuinely different passwords', async () => {
    const params = fastKdf();
    const a = await deriveKeys('Café-Zürich-Ω', params);
    const b = await deriveKeys('Cafe-Zurich-Omega', params);
    expect(timingSafeEqual(a.authKey, b.authKey)).toBe(false);
  });
});

describe('key derivation', () => {
  it('is deterministic for one salt and divergent across salts', async () => {
    const salt = randomBytes(16);
    const first = await deriveKeys('correct horse', fastKdf(salt));
    const second = await deriveKeys('correct horse', fastKdf(salt));
    expect(timingSafeEqual(first.authKey, second.authKey)).toBe(true);

    const other = await deriveKeys('correct horse', fastKdf(randomBytes(16)));
    expect(timingSafeEqual(first.authKey, other.authKey)).toBe(false);
  });

  it('separates the vault key from the auth key', async () => {
    const keys = await deriveKeys('x'.repeat(12), fastKdf());
    // Non-extractable by construction: the vault key cannot be read back out.
    expect(keys.vaultKey.extractable).toBe(false);
    expect(keys.vaultKey.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    expect(keys.authKey).toHaveLength(32);
  });

  it('supports the PBKDF2 fallback path', async () => {
    const keys = await deriveKeys('fallback password', fastPbkdf2());
    const message = utf8('hello');
    const sealed = await seal(keys.vaultKey, message, new Uint8Array(0));
    expect(await open(keys.vaultKey, sealed, new Uint8Array(0))).toEqual(message);
  });
});

describe('AES-256-GCM', () => {
  it('round-trips and rejects tampering', async () => {
    const { vaultKey } = await deriveKeys('key material', fastKdf());
    const aad = utf8('header');
    const plaintext = utf8('αβγ secret 𝔄');
    const sealed = await seal(vaultKey, plaintext, aad);

    expect(await open(vaultKey, sealed, aad)).toEqual(plaintext);

    const flipped = { ...sealed, ciphertext: Uint8Array.from(sealed.ciphertext) };
    flipped.ciphertext[0] ^= 0x01;
    await expect(open(vaultKey, flipped, aad)).rejects.toBeInstanceOf(DecryptionError);

    await expect(open(vaultKey, sealed, utf8('different header'))).rejects.toBeInstanceOf(
      DecryptionError,
    );
  });

  it('uses a fresh IV for every message', async () => {
    const { vaultKey } = await deriveKeys('key material', fastKdf());
    const seen = new Set<string>();
    for (let i = 0; i < 64; i++) {
      const sealed = await seal(vaultKey, utf8('same plaintext'), new Uint8Array(0));
      seen.add(toBase64(sealed.iv));
    }
    expect(seen.size).toBe(64);
  });
});

describe('envelope', () => {
  it('round-trips a document', async () => {
    const params = fastKdf();
    const { vaultKey } = await deriveKeys('master', params);
    const plaintext = utf8(JSON.stringify({ items: ['αβγ', '𝔄'] }));
    const envelope = await sealEnvelope(vaultKey, params, plaintext);

    expect(envelope.format).toBe(ENVELOPE_FORMAT);
    expect(envelope.writes).toBe(1);
    expect(await openEnvelope(vaultKey, envelope)).toEqual(plaintext);
  });

  it('counts writes and preserves createdAt', async () => {
    const params = fastKdf();
    const { vaultKey } = await deriveKeys('master', params);
    const first = await sealEnvelope(vaultKey, params, utf8('one'));
    const second = await sealEnvelope(vaultKey, params, utf8('two'), first);
    expect(second.writes).toBe(2);
    expect(second.createdAt).toBe(first.createdAt);
  });

  it('refuses a wrong master password without saying why', async () => {
    const params = fastKdf();
    const right = await deriveKeys('right password', params);
    const wrong = await deriveKeys('wrong password', params);
    const envelope = await sealEnvelope(right.vaultKey, params, utf8('secret'));
    await expect(openEnvelope(wrong.vaultKey, envelope)).rejects.toBeInstanceOf(DecryptionError);
  });

  it('refuses a KDF downgrade, because the header is authenticated', async () => {
    const params = fastKdf();
    const { vaultKey } = await deriveKeys('master', params);
    const envelope = await sealEnvelope(vaultKey, params, utf8('secret'));

    // An attacker rewrites the work factor to make offline grinding cheaper.
    const weakened = {
      ...envelope,
      kdf: { ...envelope.kdf, iterations: 1, memoryKiB: 8 } as typeof envelope.kdf,
    };
    await expect(openEnvelope(vaultKey, weakened)).rejects.toBeInstanceOf(DecryptionError);
  });

  it('rejects a format it does not understand', async () => {
    const params = fastKdf();
    const { vaultKey } = await deriveKeys('master', params);
    const envelope = await sealEnvelope(vaultKey, params, utf8('secret'));
    await expect(
      openEnvelope(vaultKey, { ...envelope, format: 99 as typeof envelope.format }),
    ).rejects.toBeInstanceOf(UnsupportedEnvelopeError);
  });

  it('serialises KDF parameters without loss', () => {
    for (const params of [fastKdf(randomBytes(16)), fastPbkdf2()]) {
      expect(deserializeKdf(serializeKdf(params))).toEqual(params);
    }
  });

  it('builds associated data deterministically and sensitively', () => {
    const kdf = serializeKdf(fastKdf());
    expect(headerAad(1, 'AES-256-GCM', kdf)).toEqual(headerAad(1, 'AES-256-GCM', kdf));
    expect(headerAad(1, 'AES-256-GCM', kdf)).not.toEqual(
      headerAad(1, 'AES-256-GCM', { ...kdf, iterations: 2 } as typeof kdf),
    );
  });
});

describe('Argon2 probe', () => {
  it('reports what the runtime will actually do, not what it advertises', async () => {
    const { argon2Status, probeArgon2 } = await import('./kdf');
    expect(await probeArgon2()).toBe(true); // Node compiles WASM freely
    expect(argon2Status()).toBe(true);
    // Cached: the second call must not re-probe or disagree with the first.
    expect(await probeArgon2()).toBe(true);
  });
});

# UniPass

A local-first, zero-knowledge password manager with a Unicode-aware generator.

**Phase 1 of the plan is complete and working.** The vault is created, encrypted,
stored, reopened and searched entirely on the device. Nothing is sent anywhere,
because there is nowhere yet to send it.

```bash
npm install
npm run dev        # development server
npm run check      # typecheck, lint, 77 unit tests
npm run build      # production bundle
```

For the browser-level test, which is the one that matters:

```bash
npm i -D playwright && npx playwright install chromium
npm run build && npm run preview &
npm run e2e
```

---

## What is built

| Area | State |
|---|---|
| Argon2id key derivation, PBKDF2-SHA256 fallback | done |
| AES-256-GCM vault envelope with authenticated header | done |
| IndexedDB persistence via Dexie | done |
| Unicode password generator, four presets, on-screen keyboard | done |
| Item CRUD, tags, accent-folding search, clipboard auto-clear | done |
| Auto-lock on idle and on hidden tab | done |
| Master-password change, encrypted and plaintext export, import with merge | done |
| Cloud sync (Phase 2) | not started |
| Browser extension (Phase 3) | not started |
| TOTP codes, breach checking, sharing (Phase 4) | secrets are stored; codes are not generated |
| PWA service worker and install manifest (Phase 7 of the plan) | not started |

## Architecture

```
src/
  crypto/      encoding, key derivation, AEAD, envelope format
  generator/   character sets, unbiased randomness, generation, strength
  vault/       data model, Dexie schema, repository, clipboard
  state/       the single Zustand store
  ui/          React components
```

The dependency arrows point one way: `ui -> state -> vault -> crypto`, with
`generator` standing alone. Nothing in `crypto` imports anything above it.

### The key ladder

```
master password
  |  NFC normalisation
  v
Argon2id(salt, m=64 MiB, t=3, p=1)   or   PBKDF2-SHA256(salt, 600,000)
  |
  v
MK (32 bytes)
  |-- HKDF-SHA256, info "unipass/v1/vek" --> VEK, a non-extractable AES-256-GCM key
  `-- HKDF-SHA256, info "unipass/v1/auth" --> AuthKey, reserved for Phase 2
```

The vault key is imported as non-extractable, so script cannot read it back out
of the browser's crypto implementation.

### The envelope

A vault on disk is one row: a plaintext header and one sealed blob.

```json
{
  "format": 1,
  "cipher": "AES-256-GCM",
  "kdf": { "algo": "argon2id", "memoryKiB": 65536, "iterations": 3,
           "parallelism": 1, "salt": "…" },
  "iv": "…", "ciphertext": "…",
  "createdAt": "…", "updatedAt": "…", "writes": 7
}
```

The header must be plaintext, because the client has to read the KDF parameters
before it can derive the key that would decrypt them. It is therefore bound into
the GCM associated data, canonically serialised field by field. An attacker who
rewrites `iterations: 3` to `iterations: 1`, hoping for a cheaper offline attack,
produces an envelope that no longer opens at all. There is a test for this.

## Three places the original plan was wrong

The plan was sound in its architecture. Three details in it would have shipped
bugs, and all three are the same kind of bug: correct-looking code that fails
only on the inputs the plan was written to support.

**1. Modulo bias.** The plan's generator used `array[i] % UNICODE_CHARS.length`.
That favours the low-indexed characters whenever the pool size does not divide
2³². The fix is rejection sampling, in `src/generator/random.ts`. It costs
nothing, and an advantage handed to an attacker for nothing is the most expensive
kind.

**2. String indexing breaks the astral planes.** The plan indexed a string with
`UNICODE_CHARS[i]`, which addresses UTF-16 code units. The moment a character
above U+FFFF enters the set — `𝔄`, say — that returns half a surrogate pair, and
the generated password contains a lone surrogate that cannot survive UTF-8.
Every character set here is built with `Array.from`, and `isSafeCodePoint`
rejects anything that is not a single NFC-stable code point.

**3. The master password needs normalising; the stored passwords must not be.**
`é` typed on macOS arrives as U+0065 U+0301; the same keystroke on Windows
arrives as U+00E9. Those are different byte strings, so they derive different
keys, so a vault created on one machine could not be opened on the other. Master
passwords are normalised to NFC before derivation. Item passwords are never
touched — the service on the other end compares bytes, and so do we.

A fourth was found by running the thing: the initial Content Security Policy
omitted `'wasm-unsafe-eval'`, which blocks WebAssembly compilation, which silently
disabled Argon2id. The availability check was a feature test (`typeof WebAssembly`)
and so reported success while the KDF failed. It is now a probe that compiles an
empty module and believes the result.

## The Unicode question

Unicode passwords buy real entropy. The `unicode-wide` preset draws from a pool
of roughly 355 characters, so each one carries about 8.5 bits against the 6.5 of
a full ASCII set. They also cost things the plan did not price:

- Some login forms reject non-ASCII. Some accept it and truncate silently.
- Some normalise input server-side, so the password you set is not the password
  you can type back.
- Homoglyphs are unreadable by design. Latin `e`, Cyrillic `е` and Greek `ε` are
  one glyph to a human and three to a comparison.
- Without an on-screen keyboard, a Greek password on a US keyboard is a credential
  you can store and never use again.

So: `ascii-safe` is the default preset, confusables are excluded by default, the
generator states its warnings on every result rather than in documentation, the
on-screen keyboard marks homoglyphs in amber, and every generated password is
checked for NFC stability before it is returned. The entropy is yours to take.
The program's job is to make sure you know its price before you do.

## Threat model

| Threat | What it gets |
|---|---|
| Device stolen, vault locked | An opaque blob, a salt, and KDF parameters. Grinding Argon2id at 64 MiB is slow on purpose. |
| Device stolen, vault unlocked | Everything. Auto-lock is the only defence, and it is a timer, not a wall. |
| Backup file leaked | Nothing, if it is the encrypted export. Everything, if it is the plaintext one. |
| Clipboard read by another application | Whatever was copied, until it is cleared. See `src/vault/clipboard.ts`. |
| Script injected into the page | The vault key cannot be exported, but plaintext can be coaxed out one call at a time. The CSP and the absence of remote origins are the mitigation. |
| Forgotten master password | Nothing. There is no recovery, and that is the design, not an omission. |

## Testing

77 unit tests across three suites (`npm test`), plus a browser smoke test.

The unit tests cover the crypto round trip, tamper and downgrade rejection,
NFD/NFC agreement, generator distribution and NFC stability across all four
presets, astral-plane handling in all three length units, and defensive parsing
of untrusted import files.

The browser test is separate because the unit tests cannot prove the part that
breaks in practice: it creates a vault, generates a wide-Unicode password, types
Greek through the on-screen keyboard, locks, reloads the page, fails one unlock,
succeeds with the NFD spelling of the master password, compares the restored
password byte for byte, and reads the raw IndexedDB row to confirm no plaintext
reached the disk.

## Next

Phase 2 is sync, and the shape of it is already fixed by what exists: the
envelope is the wire format, `AuthKey` is already derived and unused, and
`mergeDocuments` already implements the last-write-wins rule a server would need.
Before that is worth building, note what LWW costs — a simultaneous edit on two
devices leaves one of them gone, without a trace and without a prompt. The plan
lists vector clocks as the advanced alternative. They are not advanced; they are
the honest version.

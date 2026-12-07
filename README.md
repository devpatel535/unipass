# UniPass

A local-first, zero-knowledge password manager with a Unicode-aware generator.

**Phase 1 is complete, and the app is now an installable PWA that runs with the
network removed.** The vault is created, encrypted, stored, reopened and searched
entirely on the device. Nothing is sent anywhere, because there is nowhere to
send it and no code here that could.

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
npm run e2e          # smoke test + PWA/offline test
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
| PWA: manifest, icons, service worker, install offer, offline operation | done |
| Persistent-storage request and durability reporting | done |
| Cloud sync (Phase 2) | not started, and may never be |
| Browser extension (Phase 3) | not started |
| TOTP codes, breach checking, sharing (Phase 4) | secrets are stored; codes are not generated |

## Architecture

```
src/
  crypto/      encoding, key derivation, AEAD, envelope format
  generator/   character sets, unbiased randomness, generation, strength
  vault/       data model, Dexie schema, repository, clipboard, storage durability
  pwa/         install, update and offline-readiness state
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

## There is no account. The master password is the whole of it.

Worth stating plainly, because the plan used the word "password" for two
unrelated things.

The **master password** is the key. It is normalised, stretched through
Argon2id, and never stored, transmitted, or written down by this program in any
form. There is no copy of it, no hash of it, and no hint. Everything in the
vault is encrypted under a key derived from it, and that is the entire security
model today.

The **account** — the email, the server-side login, the server-side 2FA — belongs
to Phase 2, which does not exist. There is no registration, no email field, no
network request, and `connect-src 'self'` in the Content Security Policy means
the page could not reach a server even if some future dependency tried.

So a local-only build is not a reduced version of the plan. It is the plan's
Phase 1, which was always the part that mattered; the account was only ever the
thing that would let two devices find each other.

## Installing, and why it matters here

The app is installable on Windows, macOS, Linux, Android and iOS. That is not
decoration for a password manager that keeps the only copy of your vault.

- **IndexedDB is evictable by default.** Browsers clear "best-effort" storage
  under disk pressure. Safari deletes script-written storage for sites left
  unvisited for seven days. Neither asks first, and neither tells you after.
- **Installing changes that.** Chromium grants durable storage to installed
  apps without prompting; an iOS home-screen web app is exempt from the
  seven-day rule that a Safari tab is not.
- The app therefore asks for persistent storage as soon as a vault exists,
  reports the answer in Settings, and says so plainly when the answer is no.

None of this is a backup. Durable storage is a promise about automatic
deletion, not about the device continuing to exist. Export.

### What the service worker does

It precaches the built assets and serves them when the network is gone. That is
all. `runtimeCaching` is empty, there are no remote origins, and the vault never
travels over the network, so there is nothing a cache could hold that would be
worth taking.

Updates use `registerType: 'prompt'`, not `autoUpdate`. A new version downloads
and then waits. Swapping the cryptography out from underneath an unlocked vault
is not a thing to do quietly, so the user is asked.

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

77 unit tests across three suites (`npm test`), plus two browser suites.

The unit tests cover the crypto round trip, tamper and downgrade rejection,
NFD/NFC agreement, generator distribution and NFC stability across all four
presets, astral-plane handling in all three length units, and defensive parsing
of untrusted import files.

`e2e/smoke.mjs` covers what unit tests cannot: it creates a vault, generates a
wide-Unicode password, types Greek through the on-screen keyboard, locks, reloads
the page, fails one unlock, succeeds with the NFD spelling of the master password,
compares the restored password byte for byte, and reads the raw IndexedDB row to
confirm no plaintext reached the disk.

`e2e/pwa.mjs` validates the manifest and every icon it declares, waits for the
service worker to activate, then disconnects the network and reloads: the app
must load from cache, unlock (Argon2id running from cache), show the item intact,
and accept a new one written with no network at all. It also synthesises the
install event to exercise that handler, which headless browsers never fire.

## Next

Nothing is required. A local-only vault on an installed app is a complete,
coherent tool, and it is the version with no server to run, no account to
breach, and no monthly bill to justify.

If sync is ever wanted, its shape is already fixed by what exists: the envelope
is the wire format, `AuthKey` is derived and unused, and `mergeDocuments`
implements the last-write-wins rule a server would need. Note what that rule
costs before adopting it — a simultaneous edit on two devices leaves one of them
gone, without a trace and without a prompt. The plan lists vector clocks as the
advanced alternative. They are not advanced; they are the honest version.

The nearer additions, in rough order of value for a local-only build, are TOTP
code generation (the secrets are already stored), a second vault on the same
device, and the browser extension — which would need to reach the vault, and so
is the first feature that would genuinely change this threat model.

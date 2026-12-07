import { useEffect, useMemo, useState } from 'react';
import { crackTime, estimateStrength } from '../generator';
import { codePointLength, hasLoneSurrogate } from '../crypto/encoding';
import { argon2Status, normalizeMasterPassword, probeArgon2 } from '../crypto/kdf';
import { useVault } from '../state/store';
import { Button, Field, SecretInput, TextInput, Toggle } from './primitives';

const MIN_MASTER_LENGTH = 10;

/** Practical cautions about a master password, stated before it is committed. */
function masterPasswordNotes(password: string): string[] {
  const notes: string[] = [];
  const chars = Array.from(password);

  if (chars.some((ch) => ch.codePointAt(0)! > 0x7f)) {
    notes.push(
      'This master password uses characters outside ASCII. It is normalised to NFC before key derivation, so the same keystrokes open the vault on any platform — but you must be able to type it on every device you intend to use.',
    );
  }
  if (password !== normalizeMasterPassword(password)) {
    notes.push(
      'As typed, this password is not in normalised form. It will be stored as its NFC equivalent, which is equivalent to what you see.',
    );
  }
  if (/\s/u.test(password)) {
    notes.push('Contains whitespace. Some on-screen keyboards insert a non-breaking space instead.');
  }
  return notes;
}

function StrengthMeter({ password }: { password: string }) {
  const strength = useMemo(() => estimateStrength(password), [password]);
  const colors = ['bad', 'bad', 'warn', 'good', 'good'] as const;
  const color = `var(--color-${colors[strength.score]})`;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-1 gap-1" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-full flex-1 rounded-full transition-colors"
            style={{ background: i <= strength.score ? color : 'var(--color-ink-3)' }}
          />
        ))}
      </div>
      <p className="text-xs text-[var(--color-muted)]">
        <span style={{ color }}>{strength.label}</span> &middot; up to{' '}
        {strength.entropyBits.toFixed(0)} bits &middot; {crackTime(strength.entropyBits)} to
        exhaust offline
      </p>
      {strength.notes.length > 0 ? (
        <p className="text-xs text-[var(--color-warn)]">{strength.notes.join(' ')}</p>
      ) : null}
    </div>
  );
}

export function LockScreen({ mode }: { mode: 'create' | 'unlock' }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [label, setLabel] = useState('My vault');
  const [revealed, setRevealed] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const busy = useVault((state) => state.busy);
  const error = useVault((state) => state.error);
  const create = useVault((state) => state.create);
  const unlock = useVault((state) => state.unlock);
  const clearError = useVault((state) => state.clearError);

  const [argon2, setArgon2] = useState<boolean | undefined>(argon2Status);
  useEffect(() => {
    void probeArgon2().then(setArgon2);
  }, []);

  const notes = useMemo(() => masterPasswordNotes(password), [password]);
  const invalid = hasLoneSurrogate(password);
  const tooShort = codePointLength(password) < MIN_MASTER_LENGTH;
  const mismatch = mode === 'create' && confirm !== password;

  const ready =
    !busy &&
    !invalid &&
    password.length > 0 &&
    (mode === 'unlock' || (!tooShort && !mismatch && acknowledged));

  const submit = () => {
    if (!ready) return;
    clearError();
    // The field is deliberately not cleared here: a failed attempt would
    // force the whole password to be retyped, and the string is already in
    // this document either way.
    if (mode === 'create') void create(password, label.trim() || 'My vault');
    else void unlock(password);
  };

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <form
        className="flex w-full max-w-md flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <header className="flex flex-col gap-1">
          <h1 className="font-mono text-2xl tracking-tight text-[var(--color-pale)]">UniPass</h1>
          <p className="text-sm text-[var(--color-muted)]">
            {mode === 'create'
              ? 'Choose a master password. It never leaves this device, and nothing here can recover it.'
              : 'Unlock the vault on this device.'}
          </p>
        </header>

        {mode === 'create' ? (
          <Field label="Vault name">
            {(id) => (
              <TextInput
                id={id}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                maxLength={60}
              />
            )}
          </Field>
        ) : null}

        <Field
          label="Master password"
          hint={
            mode === 'create' ? (
              <>
                {codePointLength(password)} code points. Minimum {MIN_MASTER_LENGTH}. Derived with{' '}
                {argon2 === undefined
                  ? 'Argon2id, if this browser permits it'
                  : argon2
                    ? 'Argon2id (64 MiB, 3 passes)'
                    : 'PBKDF2-SHA256 (600,000 iterations) — WebAssembly is blocked here'}.
              </>
            ) : undefined
          }
        >
          {(id) => (
            <div className="flex gap-2">
              <SecretInput
                id={id}
                value={password}
                onChange={setPassword}
                revealed={revealed}
                autoFocus
                placeholder="············"
              />
              <Button variant="ghost" onClick={() => setRevealed((value) => !value)} tabIndex={-1}>
                {revealed ? 'Hide' : 'Show'}
              </Button>
            </div>
          )}
        </Field>

        {mode === 'create' ? (
          <>
            <StrengthMeter password={password} />
            <Field label="Confirm master password">
              {(id) => (
                <SecretInput id={id} value={confirm} onChange={setConfirm} revealed={revealed} />
              )}
            </Field>
            {mismatch && confirm.length > 0 ? (
              <p className="text-xs text-[var(--color-bad)]">The two entries differ.</p>
            ) : null}
            <Toggle
              checked={acknowledged}
              onChange={setAcknowledged}
              label="I understand there is no recovery."
              hint="The master password is the only key. Forgotten, the vault is indistinguishable from random bytes — to an attacker, and to you."
            />
          </>
        ) : null}

        {notes.map((note) => (
          <p key={note} className="text-xs leading-relaxed text-[var(--color-warn)]">
            {note}
          </p>
        ))}

        {invalid ? (
          <p className="text-xs text-[var(--color-bad)]">
            This text contains an unpaired surrogate and cannot be used as key material.
          </p>
        ) : null}

        {error ? (
          <p className="rounded-lg border border-[var(--color-bad)]/40 bg-[var(--color-bad)]/10 px-3 py-2 text-sm text-[var(--color-bad)]">
            {error}
          </p>
        ) : null}

        <Button type="submit" variant="primary" disabled={!ready}>
          {busy ? 'Deriving key…' : mode === 'create' ? 'Create vault' : 'Unlock'}
        </Button>
      </form>
    </div>
  );
}

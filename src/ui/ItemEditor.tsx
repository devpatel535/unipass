import { useRef, useState } from 'react';
import { codePointLength } from '../crypto/encoding';
import { crackTime, estimateStrength } from '../generator';
import { useVault } from '../state/store';
import { newItem, type VaultItem } from '../vault/model';
import { GeneratorPanel } from './GeneratorPanel';
import { UnicodeKeyboard } from './UnicodeKeyboard';
import {
  Badge,
  Button,
  ConfirmByTyping,
  Field,
  SecretInput,
  Section,
  TextInput,
} from './primitives';

function hostOf(url: string): string | undefined {
  if (url.trim() === '') return undefined;
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).host;
  } catch {
    return undefined;
  }
}

export function ItemEditor({ item, onClose }: { item: VaultItem | 'new'; onClose: () => void }) {
  const [draft, setDraft] = useState<VaultItem>(() => (item === 'new' ? newItem() : { ...item }));
  const [revealed, setRevealed] = useState(item === 'new');
  const [showGenerator, setShowGenerator] = useState(item === 'new');
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);

  const upsert = useVault((state) => state.upsertItem);
  const remove = useVault((state) => state.deleteItem);
  const copy = useVault((state) => state.copy);
  const defaultPreset = useVault((state) => state.document?.settings.defaultPreset ?? 'ascii-safe');

  const patch = (next: Partial<VaultItem>) => setDraft((current) => ({ ...current, ...next }));

  /** Insert at the caret so the on-screen keyboard behaves like a keyboard. */
  const insertIntoPassword = (ch: string) => {
    const input = passwordRef.current;
    if (!input) {
      patch({ password: draft.password + ch });
      return;
    }
    const start = input.selectionStart ?? draft.password.length;
    const end = input.selectionEnd ?? start;
    const next = draft.password.slice(0, start) + ch + draft.password.slice(end);
    patch({ password: next });
    requestAnimationFrame(() => {
      input.focus();
      const caret = start + ch.length;
      input.setSelectionRange(caret, caret);
    });
  };

  const save = async () => {
    try {
      await upsert(draft);
      onClose();
    } catch {
      // The store has already surfaced the validation message.
    }
  };

  const strength = estimateStrength(draft.password);
  const host = hostOf(draft.url);
  const nonAscii = Array.from(draft.password).some((ch) => ch.codePointAt(0)! > 0x7f);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-widest text-[var(--color-muted)] uppercase">
          {item === 'new' ? 'New item' : 'Edit item'}
        </h2>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>

      <Field label="Title">
        {(id) => (
          <TextInput
            id={id}
            value={draft.title}
            onChange={(event) => patch({ title: event.target.value })}
            placeholder={host ?? 'Service name'}
            autoFocus={item === 'new'}
          />
        )}
      </Field>

      <Field label="Username">
        {(id) => (
          <div className="flex gap-2">
            <TextInput
              id={id}
              value={draft.username}
              onChange={(event) => patch({ username: event.target.value })}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              variant="ghost"
              disabled={draft.username === ''}
              onClick={() => void copy(draft.username, 'Username')}
            >
              Copy
            </Button>
          </div>
        )}
      </Field>

      <Field
        label="Password"
        hint={
          <>
            {codePointLength(draft.password)} code points &middot; {draft.password.length} UTF-16
            units &middot; stored byte-exact, never normalised.
          </>
        }
      >
        {(id) => (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <SecretInput
                id={id}
                ref={passwordRef}
                value={draft.password}
                onChange={(value) => patch({ password: value })}
                revealed={revealed}
              />
              <Button variant="ghost" onClick={() => setRevealed((value) => !value)} tabIndex={-1}>
                {revealed ? 'Hide' : 'Show'}
              </Button>
              <Button
                variant="ghost"
                disabled={draft.password === ''}
                onClick={() => void copy(draft.password, 'Password')}
              >
                Copy
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                tone={
                  strength.score >= 4 ? 'good' : strength.score >= 2 ? 'warn' : 'bad'
                }
              >
                {strength.label}
              </Badge>
              <Badge>{strength.entropyBits.toFixed(0)} bits (ceiling)</Badge>
              <Badge>{crackTime(strength.entropyBits)} offline</Badge>
              {draft.generatedWith ? <Badge tone="accent">{draft.generatedWith}</Badge> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setShowGenerator((value) => !value)}>
                {showGenerator ? 'Hide generator' : 'Generate'}
              </Button>
              <Button variant="ghost" onClick={() => setShowKeyboard((value) => !value)}>
                {showKeyboard ? 'Hide keyboard' : 'Unicode keyboard'}
              </Button>
            </div>
          </div>
        )}
      </Field>

      {nonAscii ? (
        <p className="text-xs leading-relaxed text-[var(--color-warn)]">
          This password leaves ASCII. Confirm the service accepts it before you rely on it: a form
          that silently truncates or normalises your input will lock you out of your own account,
          and it will not tell you that it did.
        </p>
      ) : null}

      {showKeyboard ? (
        <Section title="Insert character">
          <UnicodeKeyboard onInsert={insertIntoPassword} />
        </Section>
      ) : null}

      {showGenerator ? (
        <Section title="Generator">
          <GeneratorPanel
            defaultPreset={defaultPreset}
            onUse={(password, presetLabel) => {
              patch({ password, generatedWith: presetLabel });
              setRevealed(true);
              setShowGenerator(false);
            }}
          />
        </Section>
      ) : null}

      <Field label="URL">
        {(id) => (
          <div className="flex gap-2">
            <TextInput
              id={id}
              value={draft.url}
              onChange={(event) => patch({ url: event.target.value })}
              placeholder="example.com"
              autoComplete="off"
              spellCheck={false}
            />
            {host ? (
              <a
                href={draft.url.includes('://') ? draft.url : `https://${draft.url}`}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center rounded-lg px-3 py-2 text-sm text-[var(--color-muted)] hover:text-[var(--color-pale)]"
              >
                Open
              </a>
            ) : null}
          </div>
        )}
      </Field>

      <Field label="TOTP secret" hint="Base32, as the service printed it. Codes arrive in Phase 4.">
        {(id) => (
          <TextInput
            id={id}
            value={draft.totp?.secret ?? ''}
            onChange={(event) => {
              const secret = event.target.value.trim();
              patch({
                totp:
                  secret === ''
                    ? undefined
                    : {
                        secret,
                        digits: draft.totp?.digits ?? 6,
                        periodSeconds: draft.totp?.periodSeconds ?? 30,
                        algorithm: draft.totp?.algorithm ?? 'SHA1',
                      },
              });
            }}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        )}
      </Field>

      <Field label="Tags">
        {(id) => (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <TextInput
                id={id}
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  const tag = tagDraft.trim();
                  if (tag !== '' && !draft.tags.includes(tag)) {
                    patch({ tags: [...draft.tags, tag] });
                  }
                  setTagDraft('');
                }}
                placeholder="Press Enter to add"
              />
            </div>
            {draft.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {draft.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => patch({ tags: draft.tags.filter((t) => t !== tag) })}
                    className="rounded-md bg-[var(--color-ink-3)] px-2 py-0.5 text-xs text-[var(--color-muted)] hover:text-[var(--color-bad)]"
                  >
                    {tag} &times;
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Field>

      <Field label="Notes">
        {(id) => (
          <textarea
            id={id}
            value={draft.notes}
            onChange={(event) => patch({ notes: event.target.value })}
            rows={4}
            className="w-full resize-y rounded-lg border border-[var(--color-line)] bg-[var(--color-ink-2)] px-3 py-2 text-sm"
          />
        )}
      </Field>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button variant="primary" onClick={() => void save()}>
          Save
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>

      {item !== 'new' ? (
        <Section title="Delete">
          <ConfirmByTyping
            word="delete"
            action="Delete this item"
            onConfirm={() => {
              void remove(draft.id);
              onClose();
            }}
          />
        </Section>
      ) : null}

      {item !== 'new' ? (
        <p className="pb-4 text-xs text-[var(--color-muted)]">
          Created {new Date(draft.createdAt).toLocaleString()} &middot; password last changed{' '}
          {new Date(draft.passwordUpdatedAt).toLocaleString()}
        </p>
      ) : null}
    </div>
  );
}

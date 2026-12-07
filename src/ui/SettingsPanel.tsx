import { useRef, useState } from 'react';
import { codePointLength } from '../crypto/encoding';
import { argon2Status } from '../crypto/kdf';
import { MAX_WRITES_PER_KEY } from '../crypto/aead';
import { PRESETS } from '../generator';
import { StorageSection } from './StorageNotice';
import { useVault } from '../state/store';
import {
  Badge,
  Button,
  ConfirmByTyping,
  Field,
  SecretInput,
  Section,
  TextInput,
} from './primitives';

function download(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const document_ = useVault((state) => state.document);
  const open = useVault((state) => state.open);
  const label = useVault((state) => state.label);
  const updateSettings = useVault((state) => state.updateSettings);
  const rename = useVault((state) => state.rename);
  const changeMaster = useVault((state) => state.changeMaster);
  const exportBackup = useVault((state) => state.exportBackup);
  const importBackup = useVault((state) => state.importBackup);
  const destroy = useVault((state) => state.destroy);
  const toast = useVault((state) => state.toast);

  const [labelDraft, setLabelDraft] = useState(label);
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  if (!document_ || !open) return null;
  const settings = document_.settings;

  const handleFile = async (file: File) => {
    try {
      const raw: unknown = JSON.parse(await file.text());
      await importBackup(raw, importPassword === '' ? undefined : importPassword);
      setImportPassword('');
    } catch (error) {
      toast(`Could not read that file: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
  };

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-widest text-[var(--color-muted)] uppercase">
          Settings
        </h2>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>

      <Section title="Vault">
        <Field label="Name">
          {(id) => (
            <div className="flex gap-2">
              <TextInput
                id={id}
                value={labelDraft}
                onChange={(event) => setLabelDraft(event.target.value)}
                maxLength={60}
              />
              <Button
                disabled={labelDraft.trim() === '' || labelDraft === label}
                onClick={() => void rename(labelDraft.trim())}
              >
                Rename
              </Button>
            </div>
          )}
        </Field>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone="accent">{open.envelope.cipher}</Badge>
          <Badge>{open.kdfParams.algo}</Badge>
          {open.kdfParams.algo === 'argon2id' ? (
            <>
              <Badge>{open.kdfParams.memoryKiB / 1024} MiB</Badge>
              <Badge>t={open.kdfParams.iterations}</Badge>
              <Badge>p={open.kdfParams.parallelism}</Badge>
            </>
          ) : (
            <Badge>{open.kdfParams.iterations.toLocaleString()} iterations</Badge>
          )}
          <Badge>{document_.items.length} items</Badge>
          <Badge
            tone={open.envelope.writes > MAX_WRITES_PER_KEY / 2 ** 8 ? 'warn' : 'neutral'}
          >
            {open.envelope.writes.toLocaleString()} writes under this key
          </Badge>
        </div>
        {argon2Status() === false ? (
          <p className="text-xs text-[var(--color-warn)]">
            WebAssembly is unavailable here, so keys are derived with PBKDF2-SHA256. It is weaker
            against custom hardware than Argon2id for the same wall-clock cost.
          </p>
        ) : null}
      </Section>

      <Section title="Storage durability">
        <StorageSection />
      </Section>

      <Section title="Behaviour">
        <Field
          label={`Clear clipboard after ${settings.clipboardClearSeconds}s`}
          hint="0 disables clearing. The clipboard is readable by every application on the machine while a secret sits in it."
        >
          {(id) => (
            <input
              id={id}
              type="range"
              min={0}
              max={120}
              step={5}
              value={settings.clipboardClearSeconds}
              onChange={(event) =>
                void updateSettings({ clipboardClearSeconds: Number(event.target.value) })
              }
              className="w-full accent-[var(--color-accent)]"
            />
          )}
        </Field>
        <Field
          label={
            settings.autoLockSeconds === 0
              ? 'Auto-lock disabled'
              : `Auto-lock after ${settings.autoLockSeconds}s idle`
          }
          hint="Also locks when the tab has been hidden for the same period."
        >
          {(id) => (
            <input
              id={id}
              type="range"
              min={0}
              max={1800}
              step={30}
              value={settings.autoLockSeconds}
              onChange={(event) =>
                void updateSettings({ autoLockSeconds: Number(event.target.value) })
              }
              className="w-full accent-[var(--color-accent)]"
            />
          )}
        </Field>
        <Field label="Default generator preset">
          {(id) => (
            <select
              id={id}
              value={settings.defaultPreset}
              onChange={(event) => void updateSettings({ defaultPreset: event.target.value })}
              className="w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-ink-2)] px-3 py-2 text-sm"
            >
              {Object.keys(PRESETS).map((id_) => (
                <option key={id_} value={id_}>
                  {id_}
                </option>
              ))}
            </select>
          )}
        </Field>
      </Section>

      <Section title="Master password">
        <Field
          label="New master password"
          hint="Changing it derives a new key from a new salt and re-encrypts the whole vault. The old key is not kept anywhere."
        >
          {(id) => <SecretInput id={id} value={next} onChange={setNext} revealed={false} />}
        </Field>
        <Field label="Confirm">
          {(id) => <SecretInput id={id} value={confirm} onChange={setConfirm} revealed={false} />}
        </Field>
        <Button
          disabled={next === '' || next !== confirm || codePointLength(next) < 10}
          onClick={() => {
            void changeMaster(next);
            setNext('');
            setConfirm('');
          }}
        >
          Change master password
        </Button>
      </Section>

      <Section title="Backup">
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
              download(
                `unipass-${new Date().toISOString().slice(0, 10)}.encrypted.json`,
                exportBackup(true),
              )
            }
          >
            Export encrypted
          </Button>
          <Button variant="ghost" onClick={() => fileRef.current?.click()}>
            Import backup
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleFile(file);
              event.target.value = '';
            }}
          />
        </div>
        <Field
          label="Master password of the file being imported"
          hint="Leave empty for a plaintext export. An encrypted backup opens only with the password it was sealed under — which may not be the one you use now."
        >
          {(id) => (
            <SecretInput
              id={id}
              value={importPassword}
              onChange={setImportPassword}
              revealed={false}
            />
          )}
        </Field>
        <p className="text-xs leading-relaxed text-[var(--color-muted)]">
          An encrypted export is the backup worth keeping. The plaintext export below exists because
          a vault you cannot leave is a trap, not a tool — but it is every one of your passwords, in
          a file, in the clear.
        </p>
        <ConfirmByTyping
          word="plaintext"
          action="Export unencrypted"
          onConfirm={() =>
            download(
              `unipass-${new Date().toISOString().slice(0, 10)}.PLAINTEXT.json`,
              exportBackup(false),
            )
          }
        />
      </Section>

      <Section title="Destroy vault">
        <p className="text-xs leading-relaxed text-[var(--color-muted)]">
          Removes the encrypted vault from this device. Without an export, nothing recovers it.
        </p>
        <ConfirmByTyping word="destroy" action="Destroy this vault" onConfirm={() => void destroy()} />
      </Section>

      <div className="h-4" />
    </div>
  );
}

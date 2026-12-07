import type { ReactNode, ComponentPropsWithRef, InputHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { useId, useState } from 'react';

export function Button({
  variant = 'default',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 select-none';
  const tones = {
    default: 'bg-[var(--color-ink-3)] text-[var(--color-pale)] hover:bg-[var(--color-line)]',
    primary: 'bg-[var(--color-accent)] text-[var(--color-ink)] hover:brightness-110',
    ghost: 'text-[var(--color-muted)] hover:bg-[var(--color-ink-3)] hover:text-[var(--color-pale)]',
    danger: 'bg-[var(--color-bad)]/15 text-[var(--color-bad)] hover:bg-[var(--color-bad)]/25',
  } as const;
  return <button type="button" className={`${base} ${tones[variant]} ${className}`} {...props} />;
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium tracking-wide text-[var(--color-muted)] uppercase">
        {label}
      </label>
      {children(id)}
      {hint ? <p className="text-xs leading-relaxed text-[var(--color-muted)]">{hint}</p> : null}
    </div>
  );
}

const inputClass =
  'w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-ink-2)] px-3 py-2 text-sm text-[var(--color-pale)] placeholder:text-[var(--color-muted)]/60';

export function TextInput({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${inputClass} ${className}`} {...props} />;
}

/**
 * An input for a secret.
 *
 * `type="text"` with masking done in CSS, never `type="password"`: password
 * inputs invite the browser's own manager to intervene, and some mobile
 * keyboards apply autocorrection to them. Every correction feature is turned
 * off explicitly, because a keyboard that helpfully replaces a straight quote
 * with a curly one has silently changed the secret.
 */
export function SecretInput({
  value,
  onChange,
  revealed,
  className = '',
  ...props
}: Omit<ComponentPropsWithRef<'input'>, 'value' | 'onChange' | 'type'> & {
  value: string;
  onChange: (value: string) => void;
  revealed: boolean;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      data-gramm="false"
      className={`secret-input ${inputClass} ${revealed ? '' : '[-webkit-text-security:disc] [text-security:disc]'} ${className}`}
      {...props}
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm text-[var(--color-pale)]">{label}</span>
        {hint ? <span className="text-xs text-[var(--color-muted)]">{hint}</span> : null}
      </span>
    </label>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'accent';
}) {
  const tones = {
    neutral: 'bg-[var(--color-ink-3)] text-[var(--color-muted)]',
    good: 'bg-[var(--color-good)]/15 text-[var(--color-good)]',
    warn: 'bg-[var(--color-warn)]/15 text-[var(--color-warn)]',
    bad: 'bg-[var(--color-bad)]/15 text-[var(--color-bad)]',
    accent: 'bg-[var(--color-accent)]/15 text-[var(--color-accent)]',
  } as const;
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[11px] ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-[var(--color-line)]/60 bg-[var(--color-ink-2)]/60 p-4">
      <h3 className="text-xs font-semibold tracking-widest text-[var(--color-muted)] uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A confirmation that requires typing the exact word, for destructive acts. */
export function ConfirmByTyping({
  word,
  action,
  onConfirm,
}: {
  word: string;
  action: string;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState('');
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <TextInput
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        placeholder={`Type ${word} to confirm`}
        className="sm:max-w-56"
      />
      <Button
        variant="danger"
        disabled={typed !== word}
        onClick={() => {
          setTyped('');
          onConfirm();
        }}
      >
        {action}
      </Button>
    </div>
  );
}

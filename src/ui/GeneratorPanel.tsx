import { useMemo, useState } from 'react';
import {
  CHAR_CLASSES,
  CHAR_CLASS_ORDER,
  GeneratorError,
  MAX_LENGTH,
  MIN_LENGTH,
  PRESETS,
  buildPool,
  crackTime,
  generatePassword,
  type CharClassId,
  type GeneratedPassword,
  type GeneratorOptions,
  type PresetId,
} from '../generator';
import { Badge, Button, Field, Toggle } from './primitives';

/** Inspect a password character by character. */
function CodePointTable({ password }: { password: string }) {
  const chars = Array.from(password);
  return (
    <div className="flex flex-wrap gap-1">
      {chars.map((ch, index) => {
        const code = ch.codePointAt(0)!;
        return (
          <span
            key={`${index}-${ch}`}
            title={`U+${code.toString(16).toUpperCase().padStart(4, '0')}`}
            className={`flex min-w-7 flex-col items-center rounded border px-1 py-0.5 font-mono text-[11px] ${
              code > 0xffff
                ? 'border-[var(--color-accent)]/40 text-[var(--color-accent)]'
                : code > 0x7f
                  ? 'border-[var(--color-warn)]/40 text-[var(--color-warn)]'
                  : 'border-[var(--color-line)] text-[var(--color-muted)]'
            }`}
          >
            <span className="text-sm leading-tight">{ch}</span>
            <span className="text-[9px] opacity-70">
              {code.toString(16).toUpperCase().padStart(2, '0')}
            </span>
          </span>
        );
      })}
    </div>
  );
}

export function GeneratorPanel({
  defaultPreset,
  onUse,
}: {
  defaultPreset: string;
  onUse?: (password: string, presetLabel: string) => void;
}) {
  const initialPreset = (defaultPreset in PRESETS ? defaultPreset : 'ascii-safe') as PresetId;
  const [preset, setPreset] = useState<PresetId | 'custom'>(initialPreset);
  const [options, setOptions] = useState<GeneratorOptions>({ ...PRESETS[initialPreset] });
  const [revealed, setRevealed] = useState(true);

  /**
   * Generation is a side effect with a random result, so it is driven by the
   * interaction that asked for it rather than by an effect watching state.
   * An effect would also fire on mount under StrictMode twice, quietly
   * throwing away a password before anyone saw it.
   */
  const attempt = (
    next: GeneratorOptions,
  ): { result?: GeneratedPassword; error?: string } => {
    try {
      return { result: generatePassword(next) };
    } catch (cause) {
      return { error: cause instanceof GeneratorError ? cause.message : String(cause) };
    }
  };

  const [outcome, setOutcome] = useState(() => attempt(options));
  const { result, error } = outcome;

  const poolSize = useMemo(() => {
    try {
      return buildPool(options).length;
    } catch {
      return 0;
    }
  }, [options]);

  const regenerate = () => setOutcome(attempt(options));

  const apply = (next: GeneratorOptions, id: PresetId | 'custom') => {
    setPreset(id);
    setOptions(next);
    setOutcome(attempt(next));
  };

  const patch = (next: Partial<GeneratorOptions>) =>
    apply({ ...options, ...next }, 'custom');

  const applyPreset = (id: PresetId) => apply({ ...PRESETS[id] }, id);

  const toggleClass = (id: CharClassId, on: boolean) => {
    patch({
      classes: on
        ? [...options.classes, id]
        : options.classes.filter((candidate) => candidate !== id),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(PRESETS) as PresetId[]).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => applyPreset(id)}
            className={`rounded-md px-2.5 py-1 font-mono text-xs transition-colors ${
              preset === id
                ? 'bg-[var(--color-accent)] text-[var(--color-ink)]'
                : 'bg-[var(--color-ink-3)] text-[var(--color-muted)] hover:text-[var(--color-pale)]'
            }`}
          >
            {id}
          </button>
        ))}
        {preset === 'custom' ? <Badge tone="accent">custom</Badge> : null}
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-[var(--color-line)] bg-[var(--color-ink)]/70 p-3">
        {error ? (
          <p className="text-sm text-[var(--color-bad)]">{error}</p>
        ) : result ? (
          <>
            <div
              className={`secret-input min-h-10 break-all text-lg leading-snug text-[var(--color-pale)] ${revealed ? '' : 'blur-[6px] select-none'}`}
            >
              {result.password}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={result.entropyBits >= 90 ? 'good' : result.entropyBits >= 64 ? 'warn' : 'bad'}>
                {result.entropyBits.toFixed(1)} bits
              </Badge>
              <Badge>pool {result.poolSize}</Badge>
              <Badge>{result.codePoints} code points</Badge>
              <Badge>{result.utf16Units} UTF-16</Badge>
              <Badge>{result.utf8Bytes} bytes</Badge>
              <Badge tone="neutral">{crackTime(result.entropyBits)} offline</Badge>
            </div>
            {revealed ? <CodePointTable password={result.password} /> : null}
          </>
        ) : null}

        <div className="flex flex-wrap gap-2 pt-1">
          <Button onClick={regenerate}>Regenerate</Button>
          <Button variant="ghost" onClick={() => setRevealed((value) => !value)}>
            {revealed ? 'Blur' : 'Reveal'}
          </Button>
          {onUse && result ? (
            <Button
              variant="primary"
              onClick={() => onUse(result.password, preset === 'custom' ? 'custom' : preset)}
            >
              Use this password
            </Button>
          ) : null}
        </div>

        {result?.warnings.map((warning) => (
          <p key={warning} className="text-xs leading-relaxed text-[var(--color-warn)]">
            {warning}
          </p>
        ))}
      </div>

      <Field
        label={`Length — ${options.length} code points`}
        hint={`Pool is ${poolSize} characters wide, so each character carries ${poolSize > 1 ? Math.log2(poolSize).toFixed(2) : '0'} bits.`}
      >
        {(id) => (
          <input
            id={id}
            type="range"
            min={MIN_LENGTH}
            max={Math.min(MAX_LENGTH, 64)}
            value={options.length}
            onChange={(event) => patch({ length: Number(event.target.value) })}
            className="w-full accent-[var(--color-accent)]"
          />
        )}
      </Field>

      <div className="flex flex-col gap-2">
        {CHAR_CLASS_ORDER.map((id) => {
          const klass = CHAR_CLASSES.get(id)!;
          return (
            <Toggle
              key={id}
              checked={options.classes.includes(id)}
              onChange={(on) => toggleClass(id, on)}
              label={`${klass.label}${klass.ascii ? '' : ' (non-ASCII)'}`}
              hint={klass.note}
            />
          );
        })}
      </div>

      <div className="flex flex-col gap-2">
        <Toggle
          checked={options.excludeConfusables}
          onChange={(on) => patch({ excludeConfusables: on })}
          label="Exclude look-alike characters"
          hint="Drops 0 O 1 l I | and cross-script homoglyphs, keeping one representative of each."
        />
        <Toggle
          checked={options.requireEachClass}
          onChange={(on) => patch({ requireEachClass: on })}
          label="Require at least one character from each class"
          hint="Satisfies composition rules. Constrains the draw slightly; the entropy shown is the unconstrained upper bound."
        />
      </div>

      <Field label="Also exclude these characters">
        {(id) => (
          <input
            id={id}
            value={options.exclude}
            onChange={(event) => patch({ exclude: event.target.value })}
            placeholder="e.g. quotes a backend rejects"
            autoComplete="off"
            spellCheck={false}
            className="secret-input w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-ink-2)] px-3 py-2 text-sm"
          />
        )}
      </Field>
    </div>
  );
}

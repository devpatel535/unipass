import { useState } from 'react';
import { CHAR_CLASSES, CHAR_CLASS_ORDER, homoglyphsOf, type CharClassId } from '../generator';

/**
 * On-screen keyboard for characters no physical keyboard offers.
 *
 * Without it a Unicode password can be generated and stored but never typed
 * again, which makes it a hostage rather than a credential. Each key reports
 * its code point and the characters it can be mistaken for, so the user can
 * see the cost of the entropy they are choosing.
 */
export function UnicodeKeyboard({ onInsert }: { onInsert: (ch: string) => void }) {
  const [active, setActive] = useState<CharClassId>('latinExtended');
  const klass = CHAR_CLASSES.get(active)!;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {CHAR_CLASS_ORDER.map((id) => {
          const candidate = CHAR_CLASSES.get(id)!;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActive(id)}
              className={`rounded-md px-2 py-1 text-xs transition-colors ${
                id === active
                  ? 'bg-[var(--color-accent)] text-[var(--color-ink)]'
                  : 'bg-[var(--color-ink-3)] text-[var(--color-muted)] hover:text-[var(--color-pale)]'
              }`}
            >
              {candidate.label}
            </button>
          );
        })}
      </div>

      <p className="text-xs text-[var(--color-muted)]">{klass.note}</p>

      <div className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1 overflow-y-auto rounded-lg border border-[var(--color-line)]/60 bg-[var(--color-ink)]/60 p-2">
        {klass.chars.map((ch) => {
          const twins = homoglyphsOf(ch);
          const code = ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
          return (
            <button
              key={ch}
              type="button"
              onClick={() => onInsert(ch)}
              title={`U+${code}${twins.length > 0 ? ` — looks like ${twins.join(' ')}` : ''}`}
              className={`flex aspect-square items-center justify-center rounded-md font-mono text-base transition-colors hover:bg-[var(--color-accent)]/20 ${
                twins.length > 0
                  ? 'bg-[var(--color-warn)]/10 text-[var(--color-warn)]'
                  : 'bg-[var(--color-ink-3)] text-[var(--color-pale)]'
              }`}
            >
              {ch}
            </button>
          );
        })}
      </div>

      <p className="text-xs text-[var(--color-muted)]">
        Amber keys have look-alikes in another script. They raise entropy and lower your ability to
        read your own password back.
      </p>
    </div>
  );
}

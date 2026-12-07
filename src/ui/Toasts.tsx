import { useVault } from '../state/store';

export function Toasts() {
  const toasts = useVault((state) => state.toasts);
  const dismiss = useVault((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  const tones = {
    info: 'border-[var(--color-line)] bg-[var(--color-ink-3)]',
    warn: 'border-[var(--color-warn)]/40 bg-[var(--color-warn)]/10',
    error: 'border-[var(--color-bad)]/40 bg-[var(--color-bad)]/10',
  } as const;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          onClick={() => dismiss(toast.id)}
          className={`pointer-events-auto max-w-lg rounded-lg border px-4 py-2.5 text-left text-sm text-[var(--color-pale)] shadow-lg ${tones[toast.tone]}`}
        >
          {toast.text}
        </button>
      ))}
    </div>
  );
}

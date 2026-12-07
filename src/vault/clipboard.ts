/**
 * Clipboard handling.
 *
 * The clipboard is the one place a password manager is obliged to put a secret
 * in the clear, and the one place it cannot defend. Every other application on
 * the machine can read it, and on some platforms the clipboard is synced to
 * other devices within seconds. Auto-clearing narrows the window. It does not
 * close it, and this module does not pretend otherwise.
 */

export type CopyResult = { copied: boolean; willClearAt?: number; error?: string };

let pendingClear: ReturnType<typeof setTimeout> | undefined;

/**
 * Copy text, then clear the clipboard after `clearAfterSeconds`.
 *
 * Before clearing we try to read the clipboard back and clear only if it still
 * holds what we wrote, so a copy the user made in the meantime survives. Where
 * reading is denied -- Firefox and Safari deny it without a user gesture -- we
 * clear regardless, on the grounds that a leaked password costs more than a
 * lost clipboard.
 */
export async function copySecret(text: string, clearAfterSeconds: number): Promise<CopyResult> {
  if (!navigator.clipboard?.writeText) {
    return { copied: false, error: 'This browser does not expose the clipboard API.' };
  }

  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    return {
      copied: false,
      error: error instanceof Error ? error.message : 'The browser refused the copy.',
    };
  }

  if (pendingClear !== undefined) clearTimeout(pendingClear);
  if (clearAfterSeconds <= 0) return { copied: true };

  const willClearAt = Date.now() + clearAfterSeconds * 1000;
  pendingClear = setTimeout(() => {
    void clearIfUnchanged(text);
  }, clearAfterSeconds * 1000);

  return { copied: true, willClearAt };
}

async function clearIfUnchanged(expected: string): Promise<void> {
  try {
    const current = await navigator.clipboard.readText();
    if (current !== expected) return;
  } catch {
    // Reading denied: fall through and clear anyway.
  }
  try {
    await navigator.clipboard.writeText('');
  } catch {
    // Nothing further to try. The clipboard keeps the secret until it is used.
  }
}

export function cancelScheduledClear(): void {
  if (pendingClear !== undefined) {
    clearTimeout(pendingClear);
    pendingClear = undefined;
  }
}

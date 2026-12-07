/**
 * Storage durability.
 *
 * This matters more here than in almost any other kind of application. A
 * local-only password manager keeps the only copy of its vault in IndexedDB,
 * and IndexedDB is, by default, evictable. Browsers clear "best-effort"
 * storage under disk pressure; Safari clears script-writable storage for
 * sites not visited in seven days. Neither asks first, and neither tells you
 * afterwards. The vault simply is not there the next time you look.
 *
 * Persistent storage removes the automatic eviction. It does not protect
 * against the user clearing site data, and it is not a backup.
 */

export type StorageStatus = {
  /** False where the Storage API is absent (older Safari, some embeddings). */
  supported: boolean;
  /** True when the browser has promised not to evict this origin's data. */
  persisted: boolean;
  usageBytes?: number;
  quotaBytes?: number;
};

export async function storageStatus(): Promise<StorageStatus> {
  if (!navigator.storage?.persisted) return { supported: false, persisted: false };

  const persisted = await navigator.storage.persisted();
  let usageBytes: number | undefined;
  let quotaBytes: number | undefined;

  if (navigator.storage.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      usageBytes = estimate.usage;
      quotaBytes = estimate.quota;
    } catch {
      // Estimates are a courtesy, not a contract.
    }
  }

  return { supported: true, persisted, usageBytes, quotaBytes };
}

/**
 * Ask the browser to keep this origin's data.
 *
 * The answer is not up to us. Chrome grants it silently to installed apps and
 * to sites the user engages with, and refuses it otherwise without a prompt.
 * Firefox asks the user. Safari grants it to home-screen web apps. A refusal
 * is therefore not an error to retry; it is an answer, and the right response
 * is to tell the user to keep an export.
 */
export async function requestPersistence(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return 'unknown';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

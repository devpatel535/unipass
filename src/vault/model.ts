/**
 * The plaintext shape of a vault, and its validators.
 *
 * Everything in this file exists only in memory while the vault is unlocked.
 * It is never written anywhere except inside an AES-GCM envelope.
 */

import { codePointLength, hasLoneSurrogate } from '../crypto/encoding';

export const VAULT_SCHEMA = 1;

export type TotpConfig = {
  /** Base32 shared secret, as the service printed it. */
  secret: string;
  digits: 6 | 8;
  periodSeconds: number;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
};

export type VaultItem = {
  id: string;
  title: string;
  username: string;
  /**
   * Stored byte-exact. Never normalised, never trimmed, never case-folded.
   * The service on the other end compares bytes; so do we.
   */
  password: string;
  url: string;
  notes: string;
  /** The plan's `security_code`: a TOTP seed, when the entry has one. */
  totp?: TotpConfig;
  tags: string[];
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
  /** When the password itself last changed, for Phase 4 health checks. */
  passwordUpdatedAt: string;
  /** Which generator preset produced the password, if one did. */
  generatedWith?: string;
};

export type VaultSettings = {
  /** Clear the clipboard this many seconds after a copy. 0 disables. */
  clipboardClearSeconds: number;
  /** Lock the vault after this many seconds of inactivity. 0 disables. */
  autoLockSeconds: number;
  /** Default generator preset offered in the UI. */
  defaultPreset: string;
  theme: 'dark' | 'light' | 'system';
};

export const DEFAULT_SETTINGS: VaultSettings = {
  clipboardClearSeconds: 10,
  autoLockSeconds: 300,
  defaultPreset: 'ascii-safe',
  theme: 'dark',
};

export type VaultDocument = {
  schema: typeof VAULT_SCHEMA;
  items: VaultItem[];
  settings: VaultSettings;
};

export function emptyDocument(): VaultDocument {
  return { schema: VAULT_SCHEMA, items: [], settings: { ...DEFAULT_SETTINGS } };
}

export function newItem(partial: Partial<VaultItem> = {}): VaultItem {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: '',
    username: '',
    password: '',
    url: '',
    notes: '',
    tags: [],
    favorite: false,
    createdAt: now,
    updatedAt: now,
    passwordUpdatedAt: now,
    ...partial,
  };
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const MAX_FIELD = 10_000;
const MAX_NOTES = 100_000;

/**
 * Reject strings that cannot survive a UTF-8 round trip.
 *
 * A lone surrogate reaching `TextEncoder` becomes U+FFFD, and the password the
 * user saved is not the password that comes back. Better to refuse the save
 * than to return a plausible forgery of it later.
 */
function checkText(value: unknown, field: string, max = MAX_FIELD): string {
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text.`);
  if (hasLoneSurrogate(value)) {
    throw new ValidationError(
      `${field} contains an unpaired surrogate, which cannot be stored without corruption.`,
    );
  }
  if (codePointLength(value) > max) {
    throw new ValidationError(`${field} is longer than ${max} characters.`);
  }
  return value;
}

export function validateItem(item: VaultItem): VaultItem {
  if (typeof item.id !== 'string' || item.id.length === 0) {
    throw new ValidationError('Item id is missing.');
  }
  checkText(item.title, 'Title', 500);
  checkText(item.username, 'Username');
  checkText(item.password, 'Password');
  checkText(item.url, 'URL', 2000);
  checkText(item.notes, 'Notes', MAX_NOTES);
  if (!Array.isArray(item.tags)) throw new ValidationError('Tags must be a list.');
  for (const tag of item.tags) checkText(tag, 'Tag', 100);
  if (item.title.trim() === '' && item.username.trim() === '' && item.url.trim() === '') {
    throw new ValidationError('An item needs at least a title, a username, or a URL.');
  }
  if (item.totp) {
    checkText(item.totp.secret, 'TOTP secret', 512);
    if (item.totp.digits !== 6 && item.totp.digits !== 8) {
      throw new ValidationError('TOTP digits must be 6 or 8.');
    }
    if (!Number.isInteger(item.totp.periodSeconds) || item.totp.periodSeconds <= 0) {
      throw new ValidationError('TOTP period must be a positive whole number of seconds.');
    }
  }
  return item;
}

function parseSettings(raw: unknown): VaultSettings {
  const source = (raw ?? {}) as Partial<VaultSettings>;
  const num = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
  return {
    clipboardClearSeconds: num(
      source.clipboardClearSeconds,
      DEFAULT_SETTINGS.clipboardClearSeconds,
    ),
    autoLockSeconds: num(source.autoLockSeconds, DEFAULT_SETTINGS.autoLockSeconds),
    defaultPreset:
      typeof source.defaultPreset === 'string'
        ? source.defaultPreset
        : DEFAULT_SETTINGS.defaultPreset,
    theme:
      source.theme === 'light' || source.theme === 'dark' || source.theme === 'system'
        ? source.theme
        : DEFAULT_SETTINGS.theme,
  };
}

/**
 * Parse an untrusted vault document: anything that arrived from an import
 * file, or from a build of this program older or newer than this one.
 */
export function parseVaultDocument(raw: unknown): VaultDocument {
  if (typeof raw !== 'object' || raw === null) {
    throw new ValidationError('Vault contents are not an object.');
  }
  const candidate = raw as Partial<VaultDocument>;
  if (candidate.schema !== VAULT_SCHEMA) {
    throw new ValidationError(
      `Vault schema ${String(candidate.schema)} is not supported; this build reads ${VAULT_SCHEMA}.`,
    );
  }
  if (!Array.isArray(candidate.items)) {
    throw new ValidationError('Vault items are missing.');
  }

  const seen = new Set<string>();
  const items = candidate.items.map((entry, index) => {
    const item = newItem(entry as Partial<VaultItem>);
    try {
      validateItem(item);
    } catch (error) {
      throw new ValidationError(
        `Item ${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (seen.has(item.id)) throw new ValidationError(`Duplicate item id: ${item.id}`);
    seen.add(item.id);
    return item;
  });

  return { schema: VAULT_SCHEMA, items, settings: parseSettings(candidate.settings) };
}

/** Case- and accent-insensitive search across the fields a person would search. */
export function matchesQuery(item: VaultItem, query: string): boolean {
  const needle = foldForSearch(query);
  if (needle === '') return true;
  const haystack = [item.title, item.username, item.url, item.notes, ...item.tags]
    .map(foldForSearch)
    .join('\u0000');
  return haystack.includes(needle);
}

/**
 * Fold text for comparison: compatibility-decompose, strip combining marks,
 * then case-fold.
 *
 * The upper-then-lower pass is not redundant. `'ß'.toLowerCase()` is 'ß', but
 * `'ß'.toUpperCase()` is 'SS', so routing through upper case is what makes a
 * search for "grusse" find "Grüße". The same pass folds the Greek final sigma
 * onto the medial one, and the Turkish dotless i onto 'i'.
 *
 * Used for search only. Applying this to a password would be a catastrophe,
 * which is why it lives here and not in the crypto layer.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .toLowerCase();
}

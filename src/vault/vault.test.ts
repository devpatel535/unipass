import { beforeEach, describe, expect, it } from 'vitest';
import { DecryptionError, type KdfParams } from '../crypto';
import { generatePassword, PRESETS } from '../generator';
import { setDb, UniPassDb } from './db';
import {
  ImportError,
  VaultExistsError,
  VaultNotFoundError,
  changeMasterPassword,
  createVault,
  destroyVault,
  exportEncrypted,
  exportPlaintext,
  mergeDocuments,
  readBackup,
  saveVault,
  unlockVault,
  vaultExists,
} from './repository';
import {
  ValidationError,
  emptyDocument,
  foldForSearch,
  matchesQuery,
  newItem,
  parseVaultDocument,
  validateItem,
  type VaultDocument,
} from './model';

/** Cheap KDF: these tests exercise persistence, not the work factor. */
const fastKdf: KdfParams = {
  algo: 'argon2id',
  memoryKiB: 1024,
  iterations: 1,
  parallelism: 1,
  salt: new Uint8Array(16).fill(3),
};

const MASTER = 'a-master-password-ü';

let counter = 0;

beforeEach(() => {
  // A fresh IndexedDB per test; Dexie caches schema per database name.
  setDb(new UniPassDb(`unipass-test-${counter++}`));
});

const create = () => createVault(MASTER, { label: 'Test vault', kdfParams: fastKdf });

describe('vault lifecycle', () => {
  it('creates, locks, and unlocks', async () => {
    expect(await vaultExists()).toBe(false);
    const open = await create();
    expect(await vaultExists()).toBe(true);
    expect(open.document).toEqual(emptyDocument());

    const reopened = await unlockVault(MASTER);
    expect(reopened.document).toEqual(open.document);
    expect(reopened.label).toBe('Test vault');
  });

  it('refuses a second vault on the same device', async () => {
    await create();
    await expect(create()).rejects.toBeInstanceOf(VaultExistsError);
  });

  it('refuses to unlock a vault that is not there', async () => {
    await expect(unlockVault(MASTER)).rejects.toBeInstanceOf(VaultNotFoundError);
  });

  it('refuses the wrong master password, and says nothing more', async () => {
    await create();
    await expect(unlockVault('not-the-master-password')).rejects.toBeInstanceOf(DecryptionError);
  });

  it('accepts an NFD spelling of an NFC master password', async () => {
    await create();
    const open = await unlockVault(MASTER.normalize('NFD'));
    expect(open.document.items).toHaveLength(0);
  });

  it('destroys the vault', async () => {
    await create();
    await destroyVault();
    expect(await vaultExists()).toBe(false);
  });
});

describe('persistence', () => {
  it('stores nothing in the clear but the header', async () => {
    const open = await create();
    const secret = 'correct-horse-battery-staple-πολύ';
    const document: VaultDocument = {
      ...open.document,
      items: [newItem({ title: 'Bank', username: 'ada', password: secret })],
    };
    await saveVault(open, document);

    // Read the raw row the way an attacker with the device would.
    const raw = JSON.stringify(await new UniPassDb(`unipass-test-${counter - 1}`).vaults.toArray());
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain('Bank');
    expect(raw).not.toContain('ada');
    expect(raw).toContain('argon2id'); // the header, which must stay readable
  });

  it('round-trips every kind of Unicode password byte for byte', async () => {
    const open = await create();
    const passwords = [
      'plain-ascii-123',
      'Grüße-Äpfel-Straße',
      'αβγδε-ΖΗΘ',
      'привет-мир',
      '𝔄𝕥𝔯𝔞𝔩-𝕡𝕝𝕒𝕟𝕖',
      '✓⌘⊕‡№',
      'ends-with-combining-é', // precomposed; stays precomposed
      'é-decomposed-stays-decomposed',
      '  leading and trailing spaces  ',
      'tab\there',
      'quote"back\\slash\'`',
      '👨‍👩‍👧‍👦-family-sequence',
      ...Object.values(PRESETS).map((preset) => generatePassword(preset).password),
    ];

    const items = passwords.map((password, index) =>
      newItem({ title: `item-${index}`, password }),
    );
    await saveVault(open, { ...open.document, items });

    const reopened = await unlockVault(MASTER);
    expect(reopened.document.items).toHaveLength(passwords.length);
    for (const [index, password] of passwords.entries()) {
      const stored = reopened.document.items.find((item) => item.title === `item-${index}`);
      expect(stored, `item-${index}`).toBeDefined();
      // Identity, not equivalence: no normalisation, no trimming, no folding.
      expect(stored!.password).toBe(password);
      expect(Array.from(stored!.password)).toEqual(Array.from(password));
    }
  });

  it('counts writes and advances updatedAt', async () => {
    const open = await create();
    const first = await saveVault(open, open.document);
    expect(first.writes).toBe(2); // one at creation, one here
    const second = await saveVault({ ...open, envelope: first }, open.document);
    expect(second.writes).toBe(3);
    expect(second.createdAt).toBe(first.createdAt);
  });
});

describe('changing the master password', () => {
  it('re-encrypts under a new key and retires the old one', async () => {
    const open = await create();
    const document: VaultDocument = {
      ...open.document,
      items: [newItem({ title: 'Mail', password: 'σεκρετ' })],
    };
    await saveVault(open, document);

    const next = 'an-entirely-different-master-password';
    const reopened = await changeMasterPassword(open, document, next, fastKdf);
    expect(reopened.envelope.writes).toBe(1); // a new key, a new count

    await expect(unlockVault(MASTER)).rejects.toBeInstanceOf(DecryptionError);
    const afterwards = await unlockVault(next);
    expect(afterwards.document.items[0].password).toBe('σεκρετ');
  });
});

describe('backup and import', () => {
  it('exports an encrypted backup that opens with its own password', async () => {
    const open = await create();
    const document: VaultDocument = {
      ...open.document,
      items: [newItem({ title: 'Ω', password: '𝔭𝔞𝔰𝔰' })],
    };
    const saved = await saveVault(open, document);
    const backup = exportEncrypted({ ...open, envelope: saved });

    expect(JSON.stringify(backup)).not.toContain('𝔭𝔞𝔰𝔰');
    const restored = await readBackup(backup, MASTER);
    expect(restored.items[0].password).toBe('𝔭𝔞𝔰𝔰');
    await expect(readBackup(backup, 'wrong')).rejects.toBeInstanceOf(DecryptionError);
    await expect(readBackup(backup)).rejects.toBeInstanceOf(ImportError);
  });

  it('exports and reads a plaintext backup', async () => {
    const document: VaultDocument = {
      ...emptyDocument(),
      items: [newItem({ title: 'Plain', password: 'visible' })],
    };
    const backup = exportPlaintext(document);
    expect(JSON.stringify(backup)).toContain('visible'); // this is the point of it
    expect((await readBackup(backup)).items[0].password).toBe('visible');
  });

  it('rejects anything that is not a backup', async () => {
    await expect(readBackup(null)).rejects.toBeInstanceOf(ImportError);
    await expect(readBackup({ kind: 'something-else' })).rejects.toBeInstanceOf(ImportError);
    await expect(readBackup({ kind: 'unipass.backup.encrypted' }, 'x')).rejects.toBeInstanceOf(
      ImportError,
    );
  });
});

describe('merge (last write wins)', () => {
  it('adds, replaces by timestamp, and skips the stale', () => {
    const shared = newItem({ title: 'Shared', password: 'old', updatedAt: '2026-01-01T00:00:00Z' });
    const base: VaultDocument = { ...emptyDocument(), items: [shared] };
    const incoming: VaultDocument = {
      ...emptyDocument(),
      items: [
        { ...shared, password: 'new', updatedAt: '2026-06-01T00:00:00Z' },
        newItem({ title: 'Fresh', password: 'fresh' }),
      ],
    };

    const merged = mergeDocuments(base, incoming);
    expect(merged.added).toBe(1);
    expect(merged.replaced).toBe(1);
    expect(merged.skipped).toBe(0);
    expect(merged.document.items.find((item) => item.id === shared.id)!.password).toBe('new');
  });

  it('keeps the newer local edit when the import is older', () => {
    const shared = newItem({ title: 'Shared', password: 'local', updatedAt: '2026-06-01T00:00:00Z' });
    const merged = mergeDocuments(
      { ...emptyDocument(), items: [shared] },
      {
        ...emptyDocument(),
        items: [{ ...shared, password: 'remote', updatedAt: '2026-01-01T00:00:00Z' }],
      },
    );
    expect(merged.skipped).toBe(1);
    expect(merged.document.items[0].password).toBe('local');
  });
});

describe('validation', () => {
  it('requires something to identify an item by', () => {
    expect(() => validateItem(newItem({ password: 'x' }))).toThrow(ValidationError);
    expect(() => validateItem(newItem({ title: 'ok' }))).not.toThrow();
    expect(() => validateItem(newItem({ username: 'ok' }))).not.toThrow();
    expect(() => validateItem(newItem({ url: 'ok' }))).not.toThrow();
  });

  it('refuses text that cannot survive UTF-8', () => {
    expect(() => validateItem(newItem({ title: 'ok', password: '\ud83d' }))).toThrow(
      ValidationError,
    );
    expect(() => validateItem(newItem({ title: '\udc00' }))).toThrow(ValidationError);
  });

  it('accepts every plane in an ordinary field', () => {
    expect(() =>
      validateItem(newItem({ title: '𝔅𝔞𝔫𝔨 ✓', username: 'ада', password: 'ΩΩΩ', notes: '👍' })),
    ).not.toThrow();
  });

  it('checks TOTP shape', () => {
    expect(() =>
      validateItem(
        newItem({
          title: 'ok',
          totp: { secret: 'JBSWY3DP', digits: 7 as 6, periodSeconds: 30, algorithm: 'SHA1' },
        }),
      ),
    ).toThrow(ValidationError);
    expect(() =>
      validateItem(
        newItem({
          title: 'ok',
          totp: { secret: 'JBSWY3DP', digits: 6, periodSeconds: 0, algorithm: 'SHA1' },
        }),
      ),
    ).toThrow(ValidationError);
  });

  it('parses an untrusted document defensively', () => {
    expect(() => parseVaultDocument(null)).toThrow(ValidationError);
    expect(() => parseVaultDocument({ schema: 99, items: [] })).toThrow(ValidationError);
    expect(() => parseVaultDocument({ schema: 1 })).toThrow(ValidationError);

    const duplicate = newItem({ title: 'dup' });
    expect(() =>
      parseVaultDocument({ schema: 1, items: [duplicate, { ...duplicate }] }),
    ).toThrow(ValidationError);

    // Unknown settings fall back to defaults rather than failing the import.
    const parsed = parseVaultDocument({
      schema: 1,
      items: [{ title: 'ok' }],
      settings: { autoLockSeconds: -5, theme: 'neon' },
    });
    expect(parsed.settings.autoLockSeconds).toBe(300);
    expect(parsed.settings.theme).toBe('dark');
    expect(parsed.items[0].id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('search', () => {
  it('folds case and accents, so people find what they typed', () => {
    expect(foldForSearch('Grüße')).toBe('grusse');
    const item = newItem({ title: 'Crédit Agricole', username: 'ADA@example.com', tags: ['Bank'] });
    expect(matchesQuery(item, 'credit')).toBe(true);
    expect(matchesQuery(item, 'AGRICOLE')).toBe(true);
    expect(matchesQuery(item, 'ada@')).toBe(true);
    expect(matchesQuery(item, 'bank')).toBe(true);
    expect(matchesQuery(item, '')).toBe(true);
    expect(matchesQuery(item, 'santander')).toBe(false);
  });

  it('does not fold the password, which is never searched', () => {
    const item = newItem({ title: 'x', password: 'Grüße' });
    expect(matchesQuery(item, 'grusse')).toBe(false);
  });
});

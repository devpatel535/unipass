/**
 * Persistence: the boundary between a decrypted document in memory and a
 * sealed envelope on disk.
 */

import {
  deriveKeys,
  openEnvelope,
  sealEnvelope,
  probeArgon2,
  newArgon2Params,
  newPbkdf2Params,
  deserializeKdf,
  fromUtf8,
  utf8,
  type DerivedKeys,
  type KdfParams,
  type VaultEnvelope,
} from '../crypto';
import { db, PRIMARY_VAULT_ID, type VaultRecord } from './db';
import {
  emptyDocument,
  parseVaultDocument,
  VAULT_SCHEMA,
  type VaultDocument,
} from './model';

export class VaultNotFoundError extends Error {
  constructor() {
    super('No vault exists on this device.');
    this.name = 'VaultNotFoundError';
  }
}

export class VaultExistsError extends Error {
  constructor() {
    super('A vault already exists on this device.');
    this.name = 'VaultExistsError';
  }
}

export async function vaultExists(id = PRIMARY_VAULT_ID): Promise<boolean> {
  return (await db().vaults.get(id)) !== undefined;
}

export async function loadRecord(id = PRIMARY_VAULT_ID): Promise<VaultRecord> {
  const record = await db().vaults.get(id);
  if (!record) throw new VaultNotFoundError();
  return record;
}

function serialize(document: VaultDocument): Uint8Array {
  return utf8(JSON.stringify(document));
}

function deserialize(bytes: Uint8Array): VaultDocument {
  return parseVaultDocument(JSON.parse(fromUtf8(bytes)));
}

/** Choose the strongest KDF this runtime can actually run, having checked. */
export async function preferredKdfParams(): Promise<KdfParams> {
  return (await probeArgon2()) ? newArgon2Params() : newPbkdf2Params();
}

export type OpenVault = {
  id: string;
  keys: DerivedKeys;
  kdfParams: KdfParams;
  document: VaultDocument;
  envelope: VaultEnvelope;
  label: string;
};

export type CreateOptions = {
  label?: string;
  id?: string;
  /** Override the KDF. Used by tests to avoid a 64 MiB derivation per case. */
  kdfParams?: KdfParams;
};

/** Create a vault from a master password. Fails if one is already present. */
export async function createVault(
  masterPassword: string,
  options: CreateOptions = {},
): Promise<OpenVault> {
  const { label = 'My vault', id = PRIMARY_VAULT_ID } = options;
  if (await vaultExists(id)) throw new VaultExistsError();

  const kdfParams = options.kdfParams ?? (await preferredKdfParams());
  const keys = await deriveKeys(masterPassword, kdfParams);
  const document = emptyDocument();
  const envelope = await sealEnvelope(keys.vaultKey, kdfParams, serialize(document));

  await db().vaults.put({ id, envelope, label, updatedAt: envelope.updatedAt });
  return { id, keys, kdfParams, document, envelope, label };
}

/**
 * Unlock a vault. Throws DecryptionError on a wrong password, which is the
 * only signal this function will give about why it failed.
 */
export async function unlockVault(
  masterPassword: string,
  id = PRIMARY_VAULT_ID,
): Promise<OpenVault> {
  const record = await loadRecord(id);
  const kdfParams = deserializeKdf(record.envelope.kdf);
  const keys = await deriveKeys(masterPassword, kdfParams);
  const document = deserialize(await openEnvelope(keys.vaultKey, record.envelope));
  return { id, keys, kdfParams, document, envelope: record.envelope, label: record.label };
}

/** Re-seal and store a document. Returns the envelope now on disk. */
export async function saveVault(open: OpenVault, document: VaultDocument): Promise<VaultEnvelope> {
  const envelope = await sealEnvelope(
    open.keys.vaultKey,
    open.kdfParams,
    serialize(document),
    open.envelope,
  );
  await db().vaults.put({
    id: open.id,
    envelope,
    label: open.label,
    updatedAt: envelope.updatedAt,
  });
  return envelope;
}

/**
 * Change the master password.
 *
 * A fresh salt and a fresh key, then one atomic write. There is no way to
 * re-encrypt in place and no reason to want one: the old key's only remaining
 * purpose is to be forgotten.
 */
export async function changeMasterPassword(
  open: OpenVault,
  document: VaultDocument,
  nextPassword: string,
  kdfParamsOverride?: KdfParams,
): Promise<OpenVault> {
  const kdfParams = kdfParamsOverride ?? (await preferredKdfParams());
  const keys = await deriveKeys(nextPassword, kdfParams);
  const envelope = await sealEnvelope(keys.vaultKey, kdfParams, serialize(document));
  await db().vaults.put({
    id: open.id,
    envelope,
    label: open.label,
    updatedAt: envelope.updatedAt,
  });
  return { ...open, keys, kdfParams, envelope, document };
}

export async function renameVault(open: OpenVault, label: string): Promise<void> {
  await db().vaults.update(open.id, { label, updatedAt: new Date().toISOString() });
}

/** Delete the vault. Irreversible without an export. */
export async function destroyVault(id = PRIMARY_VAULT_ID): Promise<void> {
  await db().vaults.delete(id);
}

export type EncryptedBackup = {
  kind: 'unipass.backup.encrypted';
  version: 1;
  exportedAt: string;
  label: string;
  envelope: VaultEnvelope;
};

export type PlaintextBackup = {
  kind: 'unipass.backup.plaintext';
  version: 1;
  exportedAt: string;
  document: VaultDocument;
};

/**
 * Encrypted backup: the envelope as it stands, readable only with the same
 * master password. This is the export to keep.
 */
export function exportEncrypted(open: OpenVault): EncryptedBackup {
  return {
    kind: 'unipass.backup.encrypted',
    version: 1,
    exportedAt: new Date().toISOString(),
    label: open.label,
    envelope: open.envelope,
  };
}

/**
 * Plaintext backup. Every password, in the clear, in a file.
 *
 * It exists because people move between password managers, and a vault you
 * cannot leave is a trap rather than a tool. The UI requires an explicit
 * confirmation before calling it.
 */
export function exportPlaintext(document: VaultDocument): PlaintextBackup {
  return {
    kind: 'unipass.backup.plaintext',
    version: 1,
    exportedAt: new Date().toISOString(),
    document,
  };
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Read either backup shape. Encrypted backups need their master password. */
export async function readBackup(
  raw: unknown,
  masterPassword?: string,
): Promise<VaultDocument> {
  if (typeof raw !== 'object' || raw === null) throw new ImportError('Not a UniPass backup.');

  // Deliberately loose: this object came from a file, so nothing about its
  // shape may be assumed before it has been checked.
  const backup = raw as { kind?: unknown; document?: unknown; envelope?: unknown };

  if (backup.kind === 'unipass.backup.plaintext') {
    return parseVaultDocument(backup.document);
  }

  if (backup.kind === 'unipass.backup.encrypted') {
    if (typeof backup.envelope !== 'object' || backup.envelope === null) {
      throw new ImportError('Backup is missing its envelope.');
    }
    if (masterPassword === undefined) {
      throw new ImportError('This backup is encrypted and needs its master password.');
    }
    const envelope = backup.envelope as VaultEnvelope;
    const kdfParams = deserializeKdf(envelope.kdf);
    const keys = await deriveKeys(masterPassword, kdfParams);
    return deserialize(await openEnvelope(keys.vaultKey, envelope));
  }

  throw new ImportError(`Unrecognised backup kind: ${String(backup.kind)}`);
}

/**
 * Merge imported items into a document.
 *
 * Items with ids already present are kept or replaced by `updatedAt`, newest
 * winning. This is last-write-wins, the same rule Phase 2 will apply across
 * devices, and it is worth knowing now what it costs: a simultaneous edit in
 * two places leaves one of them gone without a trace.
 */
export function mergeDocuments(
  base: VaultDocument,
  incoming: VaultDocument,
): { document: VaultDocument; added: number; replaced: number; skipped: number } {
  const byId = new Map(base.items.map((item) => [item.id, item]));
  let added = 0;
  let replaced = 0;
  let skipped = 0;

  for (const item of incoming.items) {
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      added++;
    } else if (item.updatedAt > existing.updatedAt) {
      byId.set(item.id, item);
      replaced++;
    } else {
      skipped++;
    }
  }

  return {
    document: { schema: VAULT_SCHEMA, items: [...byId.values()], settings: base.settings },
    added,
    replaced,
    skipped,
  };
}

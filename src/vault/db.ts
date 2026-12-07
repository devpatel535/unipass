/**
 * IndexedDB, via Dexie.
 *
 * One row per vault, holding the sealed envelope and nothing else that matters.
 * An attacker with the device and a copy of this database has a blob, a salt,
 * and the KDF parameters needed to grind against it. What they do not have is
 * the master password, which is the only part that was ever worth guarding.
 */

import Dexie, { type Table } from 'dexie';
import type { VaultEnvelope } from '../crypto/envelope';

export const PRIMARY_VAULT_ID = 'primary';

export type VaultRecord = {
  id: string;
  envelope: VaultEnvelope;
  /** Plaintext, deliberately: it lets the lock screen greet a named vault. */
  label: string;
  updatedAt: string;
};

export class UniPassDb extends Dexie {
  vaults!: Table<VaultRecord, string>;

  constructor(name = 'unipass') {
    super(name);
    this.version(1).stores({ vaults: 'id, updatedAt' });
  }
}

let instance: UniPassDb | undefined;

export function db(): UniPassDb {
  instance ??= new UniPassDb();
  return instance;
}

/** Test seam: point the module at a fresh database. */
export function setDb(next: UniPassDb | undefined): void {
  instance = next;
}

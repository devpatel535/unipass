/**
 * Application state.
 *
 * The decrypted document and the vault key live here, in memory, for exactly
 * as long as the vault is unlocked. `lock()` drops both references. It cannot
 * guarantee the bytes leave the process -- a garbage-collected runtime makes
 * no such promises -- but it removes every path this program has to them.
 */

import { create } from 'zustand';
import { DecryptionError } from '../crypto/aead';
import { copySecret, cancelScheduledClear } from '../vault/clipboard';
import {
  changeMasterPassword,
  createVault,
  destroyVault,
  exportEncrypted,
  exportPlaintext,
  mergeDocuments,
  readBackup,
  renameVault,
  saveVault,
  unlockVault,
  vaultExists,
  type OpenVault,
} from '../vault/repository';
import { requestPersistence, storageStatus } from '../vault/storage';
import {
  validateItem,
  type VaultDocument,
  type VaultItem,
  type VaultSettings,
} from '../vault/model';

export type Status = 'loading' | 'no-vault' | 'locked' | 'unlocked';

export type Toast = { id: string; text: string; tone: 'info' | 'warn' | 'error' };

type State = {
  status: Status;
  busy: boolean;
  error?: string;
  open?: OpenVault;
  document?: VaultDocument;
  label: string;
  query: string;
  selectedId?: string;
  toasts: Toast[];
  lastActivityAt: number;
  savingCount: number;
  lastSavedAt?: string;
};

type Actions = {
  init: () => Promise<void>;
  create: (masterPassword: string, label: string) => Promise<void>;
  unlock: (masterPassword: string) => Promise<void>;
  lock: () => void;
  touch: () => void;
  setQuery: (query: string) => void;
  select: (id?: string) => void;
  upsertItem: (item: VaultItem) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  updateSettings: (patch: Partial<VaultSettings>) => Promise<void>;
  rename: (label: string) => Promise<void>;
  changeMaster: (next: string) => Promise<void>;
  copy: (text: string, what: string) => Promise<void>;
  exportBackup: (encrypted: boolean) => string;
  importBackup: (raw: unknown, masterPassword?: string) => Promise<void>;
  destroy: () => Promise<void>;
  toast: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: string) => void;
  clearError: () => void;
};

const message = (error: unknown): string =>
  error instanceof DecryptionError
    ? 'That is not the master password for this vault.'
    : error instanceof Error
      ? error.message
      : String(error);

export const useVault = create<State & Actions>((set, get) => ({
  status: 'loading',
  busy: false,
  label: 'My vault',
  query: '',
  toasts: [],
  lastActivityAt: Date.now(),
  savingCount: 0,

  init: async () => {
    try {
      set({ status: (await vaultExists()) ? 'locked' : 'no-vault' });
    } catch (error) {
      set({ status: 'no-vault', error: message(error) });
    }
  },

  create: async (masterPassword, label) => {
    set({ busy: true, error: undefined });
    try {
      const open = await createVault(masterPassword, { label });
      set({
        status: 'unlocked',
        open,
        document: open.document,
        label: open.label,
        lastActivityAt: Date.now(),
      });

      /*
       * There is now something on this device worth keeping, so ask the
       * browser to keep it. A refusal is an answer, not an error: the user
       * is told, because the consequence is a vault that disappears.
       */
      void (async () => {
        const before = await storageStatus();
        if (!before.supported || before.persisted) return;
        if (!(await requestPersistence())) {
          get().toast(
            'The browser would not grant persistent storage. This vault may be evicted under disk pressure — install the app, and keep an encrypted export.',
            'warn',
          );
        }
      })();
    } catch (error) {
      set({ error: message(error) });
    } finally {
      set({ busy: false });
    }
  },

  unlock: async (masterPassword) => {
    set({ busy: true, error: undefined });
    try {
      const open = await unlockVault(masterPassword);
      set({
        status: 'unlocked',
        open,
        document: open.document,
        label: open.label,
        lastActivityAt: Date.now(),
      });
    } catch (error) {
      set({ error: message(error) });
    } finally {
      set({ busy: false });
    }
  },

  lock: () => {
    cancelScheduledClear();
    set({
      status: 'locked',
      open: undefined,
      document: undefined,
      selectedId: undefined,
      query: '',
      error: undefined,
      toasts: [],
    });
  },

  touch: () => set({ lastActivityAt: Date.now() }),
  setQuery: (query) => set({ query, lastActivityAt: Date.now() }),
  select: (selectedId) => set({ selectedId, lastActivityAt: Date.now() }),

  upsertItem: async (item) => {
    const { open, document } = get();
    if (!open || !document) return;
    try {
      validateItem(item);
    } catch (error) {
      get().toast(message(error), 'error');
      throw error;
    }

    const existing = document.items.find((candidate) => candidate.id === item.id);
    const now = new Date().toISOString();
    const next: VaultItem = {
      ...item,
      updatedAt: now,
      passwordUpdatedAt:
        existing && existing.password === item.password ? existing.passwordUpdatedAt : now,
    };
    const items = existing
      ? document.items.map((candidate) => (candidate.id === next.id ? next : candidate))
      : [...document.items, next];

    await persist(set, get, { ...document, items });
    set({ selectedId: next.id });
  },

  deleteItem: async (id) => {
    const { document } = get();
    if (!document) return;
    const items = document.items.filter((item) => item.id !== id);
    await persist(set, get, { ...document, items });
    set({ selectedId: undefined });
  },

  updateSettings: async (patch) => {
    const { document } = get();
    if (!document) return;
    await persist(set, get, { ...document, settings: { ...document.settings, ...patch } });
  },

  rename: async (label) => {
    const { open } = get();
    if (!open) return;
    await renameVault(open, label);
    set({ label });
  },

  changeMaster: async (next) => {
    const { open, document } = get();
    if (!open || !document) return;
    set({ busy: true });
    try {
      const reopened = await changeMasterPassword(open, document, next);
      set({ open: reopened, document, lastSavedAt: reopened.envelope.updatedAt });
      get().toast('Master password changed. The vault was re-encrypted under a new key.');
    } catch (error) {
      get().toast(message(error), 'error');
    } finally {
      set({ busy: false });
    }
  },

  copy: async (text, what) => {
    const seconds = get().document?.settings.clipboardClearSeconds ?? 10;
    const result = await copySecret(text, seconds);
    if (!result.copied) {
      get().toast(result.error ?? 'Copy failed.', 'error');
      return;
    }
    get().toast(
      seconds > 0
        ? `${what} copied. The clipboard will be cleared in ${seconds}s.`
        : `${what} copied.`,
    );
    set({ lastActivityAt: Date.now() });
  },

  exportBackup: (encrypted) => {
    const { open, document } = get();
    if (!open || !document) return '';
    return JSON.stringify(
      encrypted ? exportEncrypted(open) : exportPlaintext(document),
      null,
      2,
    );
  },

  importBackup: async (raw, masterPassword) => {
    const { document } = get();
    if (!document) return;
    set({ busy: true });
    try {
      const incoming = await readBackup(raw, masterPassword);
      const merged = mergeDocuments(document, incoming);
      await persist(set, get, merged.document);
      get().toast(
        `Imported: ${merged.added} added, ${merged.replaced} replaced, ${merged.skipped} already current.`,
      );
    } catch (error) {
      get().toast(message(error), 'error');
    } finally {
      set({ busy: false });
    }
  },

  destroy: async () => {
    await destroyVault();
    cancelScheduledClear();
    set({
      status: 'no-vault',
      open: undefined,
      document: undefined,
      selectedId: undefined,
      query: '',
      toasts: [],
    });
  },

  toast: (text, tone = 'info') => {
    const id = crypto.randomUUID();
    set((state) => ({ toasts: [...state.toasts, { id, text, tone }] }));
    setTimeout(() => get().dismissToast(id), 6000);
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),

  clearError: () => set({ error: undefined }),
}));

/**
 * Write a document through to disk and only then adopt it in memory.
 *
 * The order matters. Adopting first would leave the UI showing a change that
 * does not exist on disk, which is the most comfortable kind of lie a program
 * can tell its user.
 */
async function persist(
  set: (partial: Partial<State>) => void,
  get: () => State & Actions,
  document: VaultDocument,
): Promise<void> {
  const { open } = get();
  if (!open) return;
  set({ savingCount: get().savingCount + 1 });
  try {
    const envelope = await saveVault(open, document);
    set({
      open: { ...open, envelope, document },
      document,
      lastSavedAt: envelope.updatedAt,
      lastActivityAt: Date.now(),
    });
  } catch (error) {
    get().toast(`Could not save: ${message(error)}`, 'error');
    throw error;
  } finally {
    set({ savingCount: Math.max(0, get().savingCount - 1) });
  }
}

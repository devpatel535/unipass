import { useEffect } from 'react';
import { useVault } from './state/store';
import { LockScreen } from './ui/LockScreen';
import { Toasts } from './ui/Toasts';
import { VaultView } from './ui/VaultView';
import { useAutoLock } from './ui/useAutoLock';

export function App() {
  const status = useVault((state) => state.status);
  const init = useVault((state) => state.init);
  useAutoLock();

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="h-full">
      {status === 'loading' ? (
        <div className="flex h-full items-center justify-center text-sm text-[var(--color-muted)]">
          Looking for a vault on this device…
        </div>
      ) : status === 'no-vault' ? (
        <LockScreen mode="create" />
      ) : status === 'locked' ? (
        <LockScreen mode="unlock" />
      ) : (
        <VaultView />
      )}
      <Toasts />
    </div>
  );
}

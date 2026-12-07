import { useEffect } from 'react';
import { useVault } from '../state/store';

/**
 * Lock the vault after a period of inactivity, and whenever the page is
 * hidden for longer than the same period.
 *
 * An unlocked vault in an abandoned tab is the most common way a password
 * manager is defeated, and it requires no attacker skill at all -- only
 * someone else walking past the desk.
 */
export function useAutoLock(): void {
  const status = useVault((state) => state.status);
  const seconds = useVault((state) => state.document?.settings.autoLockSeconds ?? 0);

  useEffect(() => {
    if (status !== 'unlocked' || seconds <= 0) return;

    const activity = () => useVault.getState().touch();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const event of events) window.addEventListener(event, activity, { passive: true });

    const timer = setInterval(() => {
      const { lastActivityAt, savingCount } = useVault.getState();
      if (savingCount > 0) return;
      if (Date.now() - lastActivityAt >= seconds * 1000) useVault.getState().lock();
    }, 1000);

    let hiddenAt: number | undefined;
    const visibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
      } else if (hiddenAt !== undefined && Date.now() - hiddenAt >= seconds * 1000) {
        useVault.getState().lock();
      }
    };
    document.addEventListener('visibilitychange', visibility);

    return () => {
      for (const event of events) window.removeEventListener(event, activity);
      document.removeEventListener('visibilitychange', visibility);
      clearInterval(timer);
    };
  }, [status, seconds]);
}

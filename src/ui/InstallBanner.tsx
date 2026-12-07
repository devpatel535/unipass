import { useState } from 'react';
import { usePwa } from '../pwa/usePwa';
import { Button } from './primitives';

const DISMISSED_KEY = 'unipass.install-offer.dismissed';

/**
 * The offer to install.
 *
 * Installation is not cosmetic here. An installed app gets a durable storage
 * grant from Chromium without asking, and on iOS a home-screen web app is
 * exempt from the seven-day eviction that would otherwise delete the vault of
 * anyone who did not open it for a week.
 */
export function InstallBanner() {
  const { platform, standalone, canInstall, install } = usePwa();
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem(DISMISSED_KEY) === '1',
  );
  const [showIosSteps, setShowIosSteps] = useState(false);

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, '1');
    setDismissed(true);
  };

  // iOS offers no programmatic prompt, so it gets instructions instead.
  const iosOffer = platform === 'ios' && !standalone;
  if (standalone || dismissed || (!canInstall && !iosOffer)) return null;

  return (
    <div className="flex flex-col gap-2 border-b border-[var(--color-line)]/60 bg-[var(--color-accent)]/8 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-xs leading-relaxed text-[var(--color-pale)]">
          Install UniPass to keep it on this device. An installed app is given durable storage;
          a browser tab's storage can be evicted without warning, and it takes the vault with it.
        </p>
        {canInstall ? (
          <Button variant="primary" onClick={() => void install()}>
            Install
          </Button>
        ) : (
          <Button onClick={() => setShowIosSteps((value) => !value)}>
            {showIosSteps ? 'Hide steps' : 'How'}
          </Button>
        )}
        <Button variant="ghost" onClick={dismiss}>
          Not now
        </Button>
      </div>
      {showIosSteps ? (
        <p className="text-xs leading-relaxed text-[var(--color-muted)]">
          In Safari: tap Share, then <strong>Add to Home Screen</strong>. Safari deletes
          script-written storage for sites left unvisited for seven days; a home-screen app is
          exempt from that rule, and a browser tab is not.
        </p>
      ) : null}
    </div>
  );
}

/** Prompt to activate a downloaded update. Never applied without consent. */
export function UpdateBanner() {
  const { needsRefresh, refresh } = usePwa();
  if (!needsRefresh) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-[var(--color-line)]/60 bg-[var(--color-warn)]/10 px-4 py-2.5">
      <p className="flex-1 text-xs leading-relaxed text-[var(--color-pale)]">
        A new version of UniPass is downloaded and waiting. It will not take over by itself:
        replacing the cryptography beneath an unlocked vault is not something to do quietly.
      </p>
      <Button variant="primary" onClick={refresh}>
        Reload to update
      </Button>
    </div>
  );
}

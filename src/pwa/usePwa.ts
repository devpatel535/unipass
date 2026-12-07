/**
 * Progressive web app plumbing: installation, updates, offline readiness.
 */

import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

/** The event Chromium fires when it is willing to offer installation. */
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export type Platform = 'ios' | 'chromium' | 'other';

export function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; the touch point count gives it away.
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPadOS) return 'ios';
  if (/Chrome|Chromium|Edg/.test(ua)) return 'chromium';
  return 'other';
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    // Safari's own, non-standard flag for home-screen apps.
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export type PwaState = {
  platform: Platform;
  standalone: boolean;
  /** True when the browser has offered an install prompt we can trigger. */
  canInstall: boolean;
  /** Trigger it. Resolves to whether the user accepted. */
  install: () => Promise<boolean>;
  /** A new version is downloaded and waiting for permission to take over. */
  needsRefresh: boolean;
  /** Activate the waiting version and reload. */
  refresh: () => void;
  /** The service worker has finished precaching; the app now works offline. */
  offlineReady: boolean;
};

export function usePwa(): PwaState {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent>();
  const [standalone, setStandalone] = useState(isStandalone);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [update, setUpdate] = useState<(reload?: boolean) => Promise<void>>();

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      // Suppress the browser's own bar so the offer appears in context.
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setPromptEvent(undefined);
      setStandalone(isStandalone());
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    const media = window.matchMedia('(display-mode: standalone)');
    const onDisplayChange = () => setStandalone(isStandalone());
    media.addEventListener('change', onDisplayChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      media.removeEventListener('change', onDisplayChange);
    };
  }, []);

  useEffect(() => {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh: () => setNeedsRefresh(true),
      onOfflineReady: () => setOfflineReady(true),
    });
    setUpdate(() => updateSW);
  }, []);

  return {
    platform: detectPlatform(),
    standalone,
    canInstall: promptEvent !== undefined,
    install: async () => {
      if (!promptEvent) return false;
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      setPromptEvent(undefined);
      return outcome === 'accepted';
    },
    needsRefresh,
    refresh: () => {
      void update?.(true);
    },
    offlineReady,
  };
}

import { useEffect, useState } from 'react';
import { formatBytes, requestPersistence, storageStatus, type StorageStatus } from '../vault/storage';
import { Badge, Button } from './primitives';

/** Live durability status, polled once on mount and after any request. */
export function useStorageStatus(): [StorageStatus | undefined, () => Promise<void>] {
  const [status, setStatus] = useState<StorageStatus>();

  const refresh = async () => setStatus(await storageStatus());

  useEffect(() => {
    void refresh();
  }, []);

  return [status, refresh];
}

export function StorageSection() {
  const [status, refresh] = useStorageStatus();
  const [asking, setAsking] = useState(false);

  if (!status) return null;

  const ask = async () => {
    setAsking(true);
    try {
      await requestPersistence();
      await refresh();
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={status.persisted ? 'good' : 'warn'}>
          {!status.supported
            ? 'durability unknown'
            : status.persisted
              ? 'persistent'
              : 'best-effort — evictable'}
        </Badge>
        {status.usageBytes !== undefined ? (
          <Badge>
            {formatBytes(status.usageBytes)} of {formatBytes(status.quotaBytes)}
          </Badge>
        ) : null}
      </div>

      <p className="text-xs leading-relaxed text-[var(--color-muted)]">
        {status.persisted
          ? 'The browser has agreed not to evict this vault under disk pressure. That is a promise about automatic deletion only: clearing site data still removes it, and so does losing the device. Keep an encrypted export.'
          : 'This vault is stored on best-effort terms. The browser may delete it under disk pressure, and Safari deletes script-written storage for sites left unvisited for seven days. It will not ask first, and it will not tell you afterwards.'}
      </p>

      {!status.persisted && status.supported ? (
        <Button onClick={() => void ask()} disabled={asking}>
          {asking ? 'Asking…' : 'Request persistent storage'}
        </Button>
      ) : null}
    </div>
  );
}

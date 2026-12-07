import { useMemo, useState } from 'react';
import { useVault } from '../state/store';
import { matchesQuery, type VaultItem } from '../vault/model';
import { GeneratorPanel } from './GeneratorPanel';
import { ItemEditor } from './ItemEditor';
import { SettingsPanel } from './SettingsPanel';
import { Badge, Button, Section, TextInput } from './primitives';

type Pane = { kind: 'none' } | { kind: 'item'; item: VaultItem | 'new' } | { kind: 'settings' } | { kind: 'generator' };

function initials(item: VaultItem): string {
  const source = item.title.trim() || item.username.trim() || item.url.trim() || '?';
  return Array.from(source)[0]?.toUpperCase() ?? '?';
}

function ItemRow({
  item,
  selected,
  onOpen,
  onCopy,
}: {
  item: VaultItem;
  selected: boolean;
  onOpen: () => void;
  onCopy: () => void;
}) {
  return (
    <div
      className={`group flex items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
        selected ? 'bg-[var(--color-ink-3)]' : 'hover:bg-[var(--color-ink-2)]'
      }`}
    >
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-[var(--color-ink-3)] font-mono text-sm text-[var(--color-accent)]">
          {initials(item)}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm text-[var(--color-pale)]">
            {item.title.trim() || '(untitled)'}
          </span>
          <span className="truncate text-xs text-[var(--color-muted)]">
            {item.username || item.url || '—'}
          </span>
        </span>
      </button>
      {item.tags.length > 0 ? (
        <span className="hidden gap-1 sm:flex">
          {item.tags.slice(0, 2).map((tag) => (
            <Badge key={tag}>{tag}</Badge>
          ))}
        </span>
      ) : null}
      <Button
        variant="ghost"
        className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
        disabled={item.password === ''}
        onClick={onCopy}
      >
        Copy
      </Button>
    </div>
  );
}

export function VaultView() {
  const document_ = useVault((state) => state.document);
  const label = useVault((state) => state.label);
  const query = useVault((state) => state.query);
  const setQuery = useVault((state) => state.setQuery);
  const selectedId = useVault((state) => state.selectedId);
  const select = useVault((state) => state.select);
  const copy = useVault((state) => state.copy);
  const lock = useVault((state) => state.lock);
  const savingCount = useVault((state) => state.savingCount);

  const [pane, setPane] = useState<Pane>({ kind: 'none' });
  const [tagFilter, setTagFilter] = useState<string>();

  const items = useMemo(() => document_?.items ?? [], [document_]);

  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [items]);

  const visible = useMemo(
    () =>
      items
        .filter((item) => matchesQuery(item, query))
        .filter((item) => tagFilter === undefined || item.tags.includes(tagFilter))
        .sort(
          (a, b) =>
            Number(b.favorite) - Number(a.favorite) ||
            (a.title || a.username).localeCompare(b.title || b.username),
        ),
    [items, query, tagFilter],
  );

  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--color-line)]/60 px-4 py-3">
        <span className="font-mono text-sm text-[var(--color-accent)]">UniPass</span>
        <span className="truncate text-sm text-[var(--color-muted)]">{label}</span>
        <span className="flex-1" />
        {savingCount > 0 ? <Badge tone="accent">sealing…</Badge> : null}
        <Button variant="ghost" onClick={() => setPane({ kind: 'generator' })}>
          Generator
        </Button>
        <Button variant="ghost" onClick={() => setPane({ kind: 'settings' })}>
          Settings
        </Button>
        <Button onClick={lock}>Lock</Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-0 flex-1 flex-col border-[var(--color-line)]/60 lg:max-w-md lg:border-r">
          <div className="flex shrink-0 gap-2 p-4">
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search title, username, URL, notes, tags"
              autoComplete="off"
              spellCheck={false}
            />
            <Button variant="primary" onClick={() => setPane({ kind: 'item', item: 'new' })}>
              New
            </Button>
          </div>

          {tags.length > 0 ? (
            <div className="flex shrink-0 flex-wrap gap-1.5 px-4 pb-3">
              <button
                type="button"
                onClick={() => setTagFilter(undefined)}
                className={`rounded-md px-2 py-0.5 text-xs ${
                  tagFilter === undefined
                    ? 'bg-[var(--color-accent)] text-[var(--color-ink)]'
                    : 'bg-[var(--color-ink-3)] text-[var(--color-muted)]'
                }`}
              >
                all {items.length}
              </button>
              {tags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(tag === tagFilter ? undefined : tag)}
                  className={`rounded-md px-2 py-0.5 text-xs ${
                    tagFilter === tag
                      ? 'bg-[var(--color-accent)] text-[var(--color-ink)]'
                      : 'bg-[var(--color-ink-3)] text-[var(--color-muted)]'
                  }`}
                >
                  {tag} {count}
                </button>
              ))}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {visible.length === 0 ? (
              <p className="px-3 py-8 text-sm text-[var(--color-muted)]">
                {items.length === 0
                  ? 'The vault is empty. Nothing to protect yet.'
                  : 'No item matches that search.'}
              </p>
            ) : (
              visible.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  selected={item.id === selectedId}
                  onOpen={() => {
                    select(item.id);
                    setPane({ kind: 'item', item });
                  }}
                  onCopy={() => void copy(item.password, 'Password')}
                />
              ))
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {pane.kind === 'item' ? (
            <ItemEditor
              /* Keyed by identity: selecting another item remounts the editor
                 rather than reconciling a half-edited draft into it. */
              key={pane.item === 'new' ? 'new' : pane.item.id}
              item={pane.item}
              onClose={() => setPane({ kind: 'none' })}
            />
          ) : pane.kind === 'settings' ? (
            <SettingsPanel onClose={() => setPane({ kind: 'none' })} />
          ) : pane.kind === 'generator' ? (
            <div className="h-full overflow-y-auto p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold tracking-widest text-[var(--color-muted)] uppercase">
                  Generator
                </h2>
                <Button variant="ghost" onClick={() => setPane({ kind: 'none' })}>
                  Close
                </Button>
              </div>
              <GeneratorPanel
                defaultPreset={document_?.settings.defaultPreset ?? 'ascii-safe'}
                onUse={(password) => void copy(password, 'Generated password')}
              />
            </div>
          ) : (
            <div className="flex h-full items-center justify-center p-8">
              <Section title="Where you are">
                <p className="max-w-sm text-sm leading-relaxed text-[var(--color-muted)]">
                  The vault is open. It exists decrypted only in this tab's memory, and only until
                  it locks. Everything on disk is a single sealed blob: {items.length} item
                  {items.length === 1 ? '' : 's'}, indistinguishable from noise to anyone without
                  your master password.
                </p>
              </Section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

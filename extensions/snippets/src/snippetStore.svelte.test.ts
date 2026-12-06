import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ISnippetsService, SnippetRecord } from 'asyar-sdk/contracts';
import type { ExtensionContext } from 'asyar-sdk/view';
import { initializeSnippetServices, snippetStore } from './snippetStore.svelte';

function makeSnippet(overrides: Partial<SnippetRecord> = {}): SnippetRecord {
  return {
    id: 's1',
    name: 'Email',
    keyword: ';em',
    expansion: 'hello@example.com',
    createdAt: 1000,
    pinned: false,
    isPrivate: false,
    ...overrides,
  };
}

describe('snippetStore (Tier 2)', () => {
  let mockApi: ISnippetsService;
  let onChangedCb: (() => void) | null = null;

  beforeEach(() => {
    onChangedCb = null;
    snippetStore.dispose();
    snippetStore.snippets = [];

    mockApi = {
      registerShortcodes: vi.fn(),
      unregisterShortcodes: vi.fn(),
      openCreateForm: vi.fn(),
      getAll: vi.fn().mockResolvedValue([makeSnippet()]),
      getStatus: vi.fn().mockResolvedValue({ permissionGranted: true, expansionEnabled: true }),
      consumeCreatePrefill: vi.fn().mockResolvedValue(null),
      onChanged: vi.fn((cb: () => void) => {
        onChangedCb = cb;
        return () => {
          onChangedCb = null;
        };
      }),
      create: vi.fn(async (input) => makeSnippet({ id: input.id ?? 'new-1', ...input })),
      update: vi.fn(async (id, changes) => makeSnippet({ id, ...changes })),
      remove: vi.fn().mockResolvedValue(undefined),
      togglePin: vi.fn().mockResolvedValue(undefined),
      togglePrivate: vi.fn().mockResolvedValue(undefined),
      clearAll: vi.fn().mockResolvedValue(undefined),
      paste: vi.fn().mockResolvedValue(undefined),
      setExpansionEnabled: vi.fn().mockResolvedValue({ ok: true }),
      openAccessibilityPreferences: vi.fn().mockResolvedValue(undefined),
    };

    const mockContext = {
      getService: vi.fn((name: string) => (name === 'snippets' ? mockApi : null)),
    } as unknown as ExtensionContext;

    initializeSnippetServices(mockContext);
  });

  it('loads snippets and subscribes to host changes on init', async () => {
    await snippetStore.reload();
    expect(snippetStore.getAll()).toHaveLength(1);
    expect(snippetStore.getAll()[0].name).toBe('Email');
    expect(mockApi.onChanged).toHaveBeenCalledTimes(1);

    vi.mocked(mockApi.getAll).mockResolvedValueOnce([
      makeSnippet(),
      makeSnippet({ id: 's2', name: 'Sig' }),
    ]);
    onChangedCb?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(snippetStore.getAll()).toHaveLength(2);
  });

  it('creates, updates, pins, toggles private, removes, and clears snippets', async () => {
    await snippetStore.reload();

    const created = await snippetStore.create({
      id: 's2',
      name: 'Address',
      keyword: ';addr',
      expansion: '123 Main St',
    });
    expect(created.id).toBe('s2');
    expect(snippetStore.getAll().map((s) => s.id)).toContain('s2');

    await snippetStore.update('s2', { name: 'Home Address' });
    expect(snippetStore.getAll().find((s) => s.id === 's2')?.name).toBe('Home Address');

    await snippetStore.togglePin('s2');
    expect(snippetStore.getAll().find((s) => s.id === 's2')?.pinned).toBe(true);

    await snippetStore.togglePrivate('s2');
    expect(snippetStore.getAll().find((s) => s.id === 's2')?.isPrivate).toBe(true);

    await snippetStore.remove('s2');
    expect(snippetStore.getAll().find((s) => s.id === 's2')).toBeUndefined();

    await snippetStore.clearAll();
    expect(snippetStore.getAll()).toEqual([]);
  });
});

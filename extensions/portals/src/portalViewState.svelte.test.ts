import { describe, it, expect, beforeEach } from 'vitest';
import type { PortalRecord } from 'asyar-sdk/contracts';
import { portalStore } from './portalStore.svelte';
import { ALL_TAGS_VALUE, portalViewState } from './portalViewState.svelte';

const makePortal = (id: string, overrides: Partial<PortalRecord> = {}): PortalRecord => ({
  id,
  name: `Portal ${id}`,
  url: `https://example.com/${id}`,
  icon: '🌐',
  createdAt: 1,
  ...overrides,
});

describe('portalViewState', () => {
  beforeEach(() => {
    portalStore.portals = [
      makePortal('1', { name: 'Google', url: 'https://google.com', tags: ['search'] }),
      makePortal('2', { name: 'GitHub', url: 'https://github.com', pinned: true, tags: ['dev'] }),
      makePortal('3', { name: 'Docs', url: 'https://docs.asyar.org', tags: ['dev', 'docs'] }),
    ];
    portalViewState.reset();
  });

  it('orders pinned portals before unpinned ones', () => {
    expect(portalViewState.filteredPortals.map((p) => p.id)).toEqual(['2', '1', '3']);
  });

  it('filters by search query across name, url, and tags', () => {
    portalViewState.setSearch('asyar');
    expect(portalViewState.filteredPortals.map((p) => p.id)).toEqual(['3']);

    portalViewState.setSearch('search');
    expect(portalViewState.filteredPortals.map((p) => p.id)).toEqual(['1']);
  });

  it('filters by selectedTag', () => {
    portalViewState.setTag('dev');
    expect(portalViewState.filteredPortals.map((p) => p.id)).toEqual(['2', '3']);

    portalViewState.setTag(ALL_TAGS_VALUE);
    expect(portalViewState.filteredPortals).toHaveLength(3);
  });

  it('moves selection within bounds and transitions between browse, create, and edit', () => {
    expect(portalViewState.selectedIndex).toBe(0);
    portalViewState.moveSelection('down');
    expect(portalViewState.selectedIndex).toBe(1);
    portalViewState.moveSelection('up');
    expect(portalViewState.selectedIndex).toBe(0);

    const target = portalViewState.selectedPortal!;
    portalViewState.startEdit(target);
    expect(portalViewState.mode).toBe('edit');
    expect(portalViewState.editingPortal?.id).toBe(target.id);

    portalViewState.exitForm();
    expect(portalViewState.mode).toBe('browse');
    expect(portalViewState.editingPortal).toBeNull();
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ISearchService, ISnippetsService, SnippetRecord } from 'asyar-sdk/contracts';
import type { ExtensionContext } from 'asyar-sdk/view';
import { initializeSnippetServices, snippetStore } from './snippetStore.svelte';
import { snippetViewState } from './snippetViewState.svelte';

const fixtures: SnippetRecord[] = [
  { id: '1', name: 'Work Email', keyword: ';work', expansion: 'a@corp.com', createdAt: 100 },
  {
    id: '2',
    name: 'Personal Email',
    keyword: ';home',
    expansion: 'me@home.com',
    createdAt: 200,
    pinned: true,
  },
  {
    id: '3',
    name: 'Meeting Link',
    keyword: ';meet',
    expansion: 'https://meet.example',
    createdAt: 300,
  },
];

describe('snippetViewState (Tier 2)', () => {
  const rankMock = vi.fn(async (query: string, candidates: Array<{ id: string; title: string }>) =>
    candidates.filter((c) => c.title.toLowerCase().includes(query.toLowerCase())).map((c) => c.id),
  );

  beforeEach(() => {
    snippetStore.dispose();
    snippetStore.snippets = [...fixtures];
    snippetViewState.reset();
    vi.clearAllMocks();

    const mockSearch = { rank: rankMock } as unknown as ISearchService;
    const mockSnippets = {
      onChanged: vi.fn(() => () => {}),
    } as unknown as ISnippetsService;

    const ctx = {
      getService: (name: string) => {
        if (name === 'search') return mockSearch;
        if (name === 'snippets') return mockSnippets;
        return null;
      },
    } as unknown as ExtensionContext;

    initializeSnippetServices(ctx);
  });

  it('orders pinned snippets first', () => {
    const filtered = snippetViewState.getFilteredSnippets();
    expect(filtered.map((s) => s.id)).toEqual(['2', '1', '3']);
    expect(snippetViewState.pinnedCount).toBe(1);
    expect(snippetViewState.selectedSnippet?.id).toBe('2');
  });

  it('ranks via search service and preserves pinned-first order', async () => {
    await snippetViewState.setSearch('Email');
    expect(rankMock).toHaveBeenCalledTimes(1);
    expect(snippetViewState.getFilteredSnippets().map((s) => s.id)).toEqual(['2', '1']);
  });

  it('supports arrow navigation and create/edit/cancel transitions', () => {
    snippetViewState.moveSelection('down');
    expect(snippetViewState.selectedIndex).toBe(1);
    expect(snippetViewState.selectedSnippet?.id).toBe('1');

    snippetViewState.startEdit(fixtures[0]);
    expect(snippetViewState.mode).toBe('edit');
    expect(snippetViewState.editingSnippet?.id).toBe('1');

    snippetViewState.cancelEdit();
    expect(snippetViewState.mode).toBe('browse');
    expect(snippetViewState.editingSnippet).toBeNull();
  });
});

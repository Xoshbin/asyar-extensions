import { getSearchApi, snippetStore, type Snippet } from './snippetStore.svelte';

export type SnippetEditMode = 'browse' | 'edit' | 'create';

class SnippetViewStateClass {
  searchQuery = $state('');
  selectedIndex = $state(0);
  mode = $state<SnippetEditMode>('browse');
  editingSnippet = $state<Snippet | null>(null);
  private rankedIds = $state<string[] | null>(null);

  getFilteredSnippets(): Snippet[] {
    const all = snippetStore.snippets || [];
    const q = this.searchQuery.trim();

    let searched: Snippet[];
    if (!q || this.rankedIds === null) {
      searched = all;
    } else {
      const byId = new Map(all.map((s) => [s.id, s]));
      searched = this.rankedIds
        .map((id) => byId.get(id))
        .filter((s): s is Snippet => s !== undefined);
    }

    const pinned = searched.filter((s) => s.pinned);
    const rest = searched.filter((s) => !s.pinned);
    return [...pinned, ...rest];
  }

  get pinnedCount(): number {
    return this.getFilteredSnippets().filter((s) => s.pinned).length;
  }

  get selectedSnippet(): Snippet | null {
    const items = this.getFilteredSnippets();
    if (items.length === 0) return null;
    const idx = Math.max(0, Math.min(this.selectedIndex, items.length - 1));
    return items[idx] ?? null;
  }

  async setSearch(query: string, force = false): Promise<void> {
    if (!force && this.searchQuery === query) return;
    this.searchQuery = query;
    if (this.mode !== 'create' && this.mode !== 'edit') this.mode = 'browse';

    const q = query.trim();
    if (!q) {
      this.rankedIds = null;
      this.selectedIndex = 0;
      return;
    }

    const all = snippetStore.snippets || [];
    const searchApi = getSearchApi();
    let rankedIds: string[];

    if (searchApi) {
      const candidates = all.map((s) => ({
        id: s.id,
        title: s.name,
        subtitle: s.expansion,
        keywords: s.keyword ? [s.keyword] : [],
      }));
      rankedIds = await searchApi.rank(q, candidates);
    } else {
      const needle = q.toLowerCase();
      rankedIds = all
        .filter(
          (s) =>
            s.name.toLowerCase().includes(needle) ||
            s.expansion.toLowerCase().includes(needle) ||
            (s.keyword?.toLowerCase().includes(needle) ?? false),
        )
        .map((s) => s.id);
    }

    if (this.searchQuery.trim() !== q) return;
    this.rankedIds = rankedIds;
    this.selectedIndex = 0;
  }

  async selectAfterMutation(id: string): Promise<void> {
    if (this.searchQuery.trim()) {
      await this.setSearch(this.searchQuery, true);
    }
    const idx = this.getFilteredSnippets().findIndex((s) => s.id === id);
    if (idx >= 0) this.selectItem(idx);
  }

  selectItem(index: number): void {
    const items = this.getFilteredSnippets();
    if (items.length === 0) {
      this.selectedIndex = 0;
    } else {
      this.selectedIndex = Math.max(0, Math.min(index, items.length - 1));
    }
    this.mode = 'browse';
  }

  moveSelection(dir: 'up' | 'down'): void {
    const items = this.getFilteredSnippets();
    if (items.length === 0) return;
    if (dir === 'up') {
      this.selectedIndex = Math.max(0, this.selectedIndex - 1);
    } else {
      this.selectedIndex = Math.min(items.length - 1, this.selectedIndex + 1);
    }
    this.mode = 'browse';
  }

  startCreate(): void {
    this.mode = 'create';
    this.editingSnippet = null;
  }

  startEdit(snippet: Snippet): void {
    this.mode = 'edit';
    this.editingSnippet = snippet;
  }

  cancelEdit(): void {
    this.mode = 'browse';
    this.editingSnippet = null;
  }

  reset(): void {
    this.searchQuery = '';
    this.rankedIds = null;
    this.selectedIndex = 0;
    this.mode = 'browse';
    this.editingSnippet = null;
  }
}

export const snippetViewState = new SnippetViewStateClass();

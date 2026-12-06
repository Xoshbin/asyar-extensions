import { getNotesApi, noteStore, type Note } from './noteStore.svelte';

export type NoteViewMode = 'browse' | 'create' | 'edit';

class NoteViewStateClass {
  searchQuery = $state('');
  indexState = $state<'ready' | 'indexing'>('ready');
  selectedIndex = $state(0);
  mode = $state<NoteViewMode>('browse');
  editingNote = $state<Note | null>(null);
  private rankedIds = $state<string[] | null>(null);

  getFilteredNotes(): Note[] {
    const all = noteStore.notes || [];
    if (!this.searchQuery.trim() || this.rankedIds === null) return all;
    const byId = new Map(all.map((n) => [n.id, n]));
    return this.rankedIds.map((id) => byId.get(id)).filter((n): n is Note => n !== undefined);
  }

  get pinnedCount(): number {
    if (this.searchQuery.trim()) return 0;
    return (noteStore.notes || []).filter((n) => n.pinned).length;
  }

  get selectedNote(): Note | null {
    const items = this.getFilteredNotes();
    if (items.length === 0) return null;
    const idx = Math.max(0, Math.min(this.selectedIndex, items.length - 1));
    return items[idx] ?? null;
  }

  async setSearch(query: string): Promise<void> {
    this.searchQuery = query;
    this.selectedIndex = 0;

    const q = query.trim();
    if (!q) {
      this.rankedIds = null;
      this.indexState = 'ready';
      return;
    }

    const result = await getNotesApi()?.searchFull(q, 100);
    if (this.searchQuery.trim() !== q) return;

    this.indexState = result?.indexState ?? 'ready';
    this.rankedIds = (result?.items ?? []).map((n) => n.id);
  }

  async selectAfterMutation(id: string): Promise<void> {
    if (this.searchQuery.trim()) {
      await this.setSearch(this.searchQuery);
    }
    const idx = this.getFilteredNotes().findIndex((n) => n.id === id);
    if (idx >= 0) this.selectedIndex = idx;
  }

  selectItem(index: number): void {
    const items = this.getFilteredNotes();
    if (items.length === 0) {
      this.selectedIndex = 0;
      return;
    }
    this.selectedIndex = Math.max(0, Math.min(index, items.length - 1));
  }

  startCreate(): void {
    this.editingNote = null;
    this.mode = 'create';
  }

  startEdit(note: Note): void {
    this.editingNote = note;
    this.mode = 'edit';
  }

  cancelForm(): void {
    this.editingNote = null;
    this.mode = 'browse';
  }

  moveSelection(dir: 'up' | 'down'): void {
    const items = this.getFilteredNotes();
    if (items.length === 0) return;
    if (dir === 'up') {
      this.selectedIndex = Math.max(0, this.selectedIndex - 1);
    } else {
      this.selectedIndex = Math.min(items.length - 1, this.selectedIndex + 1);
    }
  }

  reset(): void {
    this.searchQuery = '';
    this.rankedIds = null;
    this.indexState = 'ready';
    this.mode = 'browse';
    this.editingNote = null;
    this.selectedIndex = 0;
  }
}

export const noteViewState = new NoteViewStateClass();

import type { PortalRecord } from 'asyar-sdk/contracts';
import { portalStore } from './portalStore.svelte';

export const ALL_TAGS_VALUE = '__all__';

export type PortalViewMode = 'browse' | 'create' | 'edit';

class PortalViewState {
  mode = $state<PortalViewMode>('browse');
  editingPortal = $state<PortalRecord | null>(null);
  selectedIndex = $state<number>(0);
  searchQuery = $state<string>('');
  selectedTag = $state<string>(ALL_TAGS_VALUE);

  filteredPortals = $derived.by(() => {
    const q = this.searchQuery.trim().toLowerCase();
    const tag = this.selectedTag;
    const list = portalStore.portals.filter((p) => {
      if (tag && tag !== ALL_TAGS_VALUE) {
        if (!p.tags?.some((item) => item === tag)) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.url.toLowerCase().includes(q) ||
        Boolean(p.tags?.some((item) => item.toLowerCase().includes(q)))
      );
    });

    const pinned = list.filter((p) => p.pinned);
    const unpinned = list.filter((p) => !p.pinned);
    return [...pinned, ...unpinned];
  });

  selectedPortal = $derived.by<PortalRecord | null>(() => {
    const list = this.filteredPortals;
    if (list.length === 0) return null;
    if (this.selectedIndex < 0 || this.selectedIndex >= list.length) {
      return list[0] ?? null;
    }
    return list[this.selectedIndex] ?? null;
  });

  setSearch(query: string): void {
    if (this.searchQuery === query) return;
    this.searchQuery = query;
    this.selectedIndex = this.filteredPortals.length > 0 ? 0 : -1;
  }

  setTag(tag: string): void {
    if (this.selectedTag === tag) return;
    this.selectedTag = tag;
    this.selectedIndex = this.filteredPortals.length > 0 ? 0 : -1;
  }

  moveSelection(direction: 'up' | 'down'): void {
    const list = this.filteredPortals;
    if (list.length === 0) {
      this.selectedIndex = -1;
      return;
    }
    if (direction === 'down') {
      this.selectedIndex = Math.min(Math.max(this.selectedIndex, 0) + 1, list.length - 1);
    } else {
      this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
    }
  }

  selectById(id: string): void {
    const idx = this.filteredPortals.findIndex((p) => p.id === id);
    if (idx >= 0) {
      this.selectedIndex = idx;
    }
  }

  startCreate(): void {
    this.mode = 'create';
    this.editingPortal = null;
  }

  startEdit(portal: PortalRecord): void {
    this.mode = 'edit';
    this.editingPortal = portal;
  }

  exitForm(): void {
    this.mode = 'browse';
    this.editingPortal = null;
  }

  reset(): void {
    this.mode = 'browse';
    this.editingPortal = null;
    this.searchQuery = '';
    this.selectedTag = ALL_TAGS_VALUE;
    this.selectedIndex = 0;
  }
}

export const portalViewState = new PortalViewState();

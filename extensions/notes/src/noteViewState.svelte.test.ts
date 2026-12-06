import { describe, it, expect, vi, beforeEach } from 'vitest';
import { initializeNoteServices, noteStore, type Note } from './noteStore.svelte';
import { noteViewState } from './noteViewState.svelte';

const mockSearchFull = vi.fn();

const mockNotes: Note[] = [
  {
    id: '1',
    title: 'Pinned Note',
    body: 'important stuff',
    createdAt: 1,
    updatedAt: 10,
    pinned: true,
  },
  {
    id: '2',
    title: 'Grocery List',
    body: 'milk and eggs',
    createdAt: 2,
    updatedAt: 20,
    pinned: false,
  },
  { id: '3', title: 'Idea', body: 'build a launcher', createdAt: 3, updatedAt: 30, pinned: false },
];

describe('noteViewState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    initializeNoteServices({
      getService(name: string) {
        if (name === 'notes') {
          return {
            searchFull: mockSearchFull,
            upsert: vi.fn().mockResolvedValue(undefined),
          } as never;
        }
        return {} as never;
      },
    } as never);

    noteStore.notes = [...mockNotes];
    noteViewState.reset();
  });

  it('returns all notes when searchQuery is empty', () => {
    expect(noteViewState.getFilteredNotes().map((n) => n.id)).toEqual(['1', '2', '3']);
  });

  it('counts pinned notes when not searching, and 0 when searching', async () => {
    expect(noteViewState.pinnedCount).toBe(1);
    mockSearchFull.mockResolvedValue({ items: [mockNotes[0]], indexState: 'ready' });
    await noteViewState.setSearch('Pinned');
    expect(noteViewState.pinnedCount).toBe(0);
  });

  it('setSearch uses searchFull ranked order and updates indexState', async () => {
    mockSearchFull.mockResolvedValue({
      items: [mockNotes[2], mockNotes[1]],
      indexState: 'indexing',
    });
    await noteViewState.setSearch('build');
    expect(mockSearchFull).toHaveBeenCalledWith('build', 100);
    expect(noteViewState.getFilteredNotes().map((n) => n.id)).toEqual(['3', '2']);
    expect(noteViewState.indexState).toBe('indexing');
  });

  it('startCreate, startEdit, and cancelForm manage form mode', () => {
    noteViewState.startCreate();
    expect(noteViewState.mode).toBe('create');
    expect(noteViewState.editingNote).toBeNull();

    noteViewState.startEdit(mockNotes[1]);
    expect(noteViewState.mode).toBe('edit');
    expect(noteViewState.editingNote?.id).toBe('2');

    noteViewState.cancelForm();
    expect(noteViewState.mode).toBe('browse');
    expect(noteViewState.editingNote).toBeNull();
  });

  it('moveSelection clamps within bounds', () => {
    noteViewState.selectItem(0);
    noteViewState.moveSelection('up');
    expect(noteViewState.selectedIndex).toBe(0);
    noteViewState.moveSelection('down');
    expect(noteViewState.selectedIndex).toBe(1);
    noteViewState.moveSelection('down');
    noteViewState.moveSelection('down');
    expect(noteViewState.selectedIndex).toBe(2);
  });
});

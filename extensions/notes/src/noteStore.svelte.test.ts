import { describe, it, expect, vi, beforeEach } from 'vitest';
import { initializeNoteServices, noteStore, type Note } from './noteStore.svelte';

const mockNotesApi = {
  getAll: vi.fn<() => Promise<Note[]>>(),
  upsert: vi.fn<(note: Note) => Promise<void>>(),
  update: vi.fn<() => Promise<void>>(),
  remove: vi.fn<() => Promise<void>>(),
  togglePin: vi.fn<() => Promise<boolean>>(),
  searchFull: vi.fn(),
  backlinks: vi.fn(),
  onChanged: vi.fn(() => () => {}),
  search: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  append: vi.fn(),
  exportMarkdown: vi.fn(),
  stickyOpen: vi.fn(),
  stickyClose: vi.fn(),
  stickyNew: vi.fn(),
  stickyIsStuck: vi.fn(),
};

const mockFeedbackApi = { report: vi.fn().mockResolvedValue(undefined) };
const mockLogApi = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

function makeNote(id: string, title: string, body: string, updatedAt = 1000): Note {
  return { id, title, body, createdAt: updatedAt, updatedAt, pinned: false };
}

describe('noteStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNotesApi.getAll.mockResolvedValue([]);
    mockNotesApi.upsert.mockResolvedValue(undefined);
    mockNotesApi.update.mockResolvedValue(undefined);
    mockNotesApi.remove.mockResolvedValue(undefined);
    mockNotesApi.togglePin.mockResolvedValue(true);

    initializeNoteServices({
      getService(name: string) {
        if (name === 'notes') return mockNotesApi as never;
        if (name === 'feedback') return mockFeedbackApi as never;
        if (name === 'log') return mockLogApi as never;
        throw new Error(`Unexpected service ${name}`);
      },
    } as never);

    noteStore.notes = [];
  });

  it('adds a note and persists via notesApi.upsert', () => {
    const n = makeNote('1', 'A', 'alpha');
    noteStore.add(n);
    expect(noteStore.notes).toHaveLength(1);
    expect(noteStore.notes[0].title).toBe('A');
    expect(mockNotesApi.upsert).toHaveBeenCalledWith(n);
  });

  it('deduplicates by id on add', () => {
    noteStore.add(makeNote('1', 'A', 'alpha'));
    noteStore.add(makeNote('1', 'A updated', 'alpha2'));
    expect(noteStore.notes).toHaveLength(1);
    expect(noteStore.notes[0].body).toBe('alpha2');
  });

  it('removes a note by id', () => {
    noteStore.add(makeNote('1', 'A', 'alpha'));
    noteStore.add(makeNote('2', 'B', 'beta'));
    noteStore.remove('1');
    expect(noteStore.notes).toHaveLength(1);
    expect(noteStore.notes[0].id).toBe('2');
    expect(mockNotesApi.remove).toHaveBeenCalledWith('1');
  });

  it('toggles pin optimistically and reorders from host', async () => {
    const ordered = [{ ...makeNote('2', 'B', 'b'), pinned: true }, makeNote('1', 'A', 'a')];
    mockNotesApi.getAll.mockResolvedValue(ordered);
    noteStore.notes = [makeNote('1', 'A', 'a'), makeNote('2', 'B', 'b')];
    noteStore.togglePin('2');
    expect(noteStore.notes.find((n) => n.id === '2')?.pinned).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(noteStore.notes.map((n) => n.id)).toEqual(['2', '1']);
  });

  it('updates partial fields and stamps updatedAt', () => {
    noteStore.add(makeNote('1', 'A', 'alpha', 100));
    noteStore.update('1', { body: 'updated body' });
    expect(noteStore.notes[0].body).toBe('updated body');
    expect(noteStore.notes[0].title).toBe('A');
    expect(noteStore.notes[0].updatedAt).toBeGreaterThan(100);
    expect(mockNotesApi.update).toHaveBeenCalled();
  });

  it('appendToToday creates today note when absent and appends when present', () => {
    const first = noteStore.appendToToday('did a thing');
    expect(noteStore.notes).toHaveLength(1);
    expect(first.body).toBe('did a thing');

    const second = noteStore.appendToToday('second thing');
    expect(noteStore.notes).toHaveLength(1);
    expect(second.body).toBe('did a thing\nsecond thing');
  });

  it('reload refetches from notesApi.getAll', async () => {
    noteStore.notes = [makeNote('stale', 'Stale', 'old')];
    mockNotesApi.getAll.mockResolvedValue([makeNote('fresh', 'Fresh', 'new')]);
    await noteStore.reload();
    expect(noteStore.notes).toHaveLength(1);
    expect(noteStore.notes[0].id).toBe('fresh');
  });
});

import type {
  IFeedbackService,
  ILogService,
  INotesService,
  NoteUpdateChanges,
  StoredNoteRecord,
} from 'asyar-sdk/contracts';
import type { ExtensionContext } from 'asyar-sdk/view';

export type Note = StoredNoteRecord;

let notesApi: INotesService | null = null;
let feedbackApi: IFeedbackService | null = null;
let logApi: ILogService | null = null;

export function initializeNoteServices(context: ExtensionContext): void {
  notesApi = context.getService<INotesService>('notes');
  feedbackApi = context.getService<IFeedbackService>('feedback');
  logApi = context.getService<ILogService>('log');
}

export function getNotesApi(): INotesService | null {
  return notesApi;
}

export function getFeedbackApi(): IFeedbackService | null {
  return feedbackApi;
}

function reportPersistenceFailure(action: string, err: unknown): void {
  logApi?.error(`[NoteStore] ${action}: ${err}`);
  void feedbackApi?.report({
    kind: 'manual',
    severity: 'warning',
    retryable: false,
    context: { message: `Note ${action.toLowerCase()} — change may not survive restart` },
  });
}

class NoteStoreClass {
  notes = $state<Note[]>([]);
  #initialized = false;

  async init(): Promise<void> {
    if (this.#initialized) return;
    this.#initialized = true;

    try {
      const data = await notesApi?.getAll();
      this.notes = data ?? [];
    } catch {
      // Keep empty default
    }
  }

  getAll(): Note[] {
    return this.notes;
  }

  add(note: Note): void {
    const plain: Note = {
      id: note.id,
      title: note.title,
      body: note.body,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      pinned: Boolean(note.pinned),
    };
    this.notes = [plain, ...this.notes.filter((n) => n.id !== plain.id)];
    notesApi?.upsert(plain).catch((err) => reportPersistenceFailure('Failed to save', err));
  }

  update(id: string, changes: NoteUpdateChanges): void {
    const updatedAt = Date.now();
    this.notes = this.notes.map((n) => (n.id === id ? { ...n, ...changes, updatedAt } : n));
    notesApi
      ?.update(id, changes, updatedAt)
      .catch((err) => reportPersistenceFailure('Failed to update', err));
  }

  remove(id: string): void {
    this.notes = this.notes.filter((n) => n.id !== id);
    notesApi?.remove(id).catch((err) => reportPersistenceFailure('Failed to delete', err));
  }

  togglePin(id: string): void {
    this.notes = this.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n));
    notesApi
      ?.togglePin(id)
      .then(() => this.#reorderFromHost())
      .catch((err) => reportPersistenceFailure('Failed to toggle pin', err));
  }

  async #reorderFromHost(): Promise<void> {
    const fresh = await notesApi?.getAll();
    if (fresh) this.notes = fresh;
  }

  appendToToday(text: string): Note {
    const d = new Date();
    const title = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const existing = this.notes.find((n) => n.title === title);
    if (existing) {
      const body = existing.body.trim() ? `${existing.body}\n${text}` : text;
      this.update(existing.id, { body });
      return { ...existing, body, updatedAt: Date.now() };
    }
    const now = Date.now();
    const note: Note = {
      id: crypto.randomUUID(),
      title,
      body: text,
      createdAt: now,
      updatedAt: now,
      pinned: false,
    };
    this.add(note);
    return note;
  }

  async reload(): Promise<void> {
    this.#initialized = false;
    await this.init();
  }
}

export const noteStore = new NoteStoreClass();

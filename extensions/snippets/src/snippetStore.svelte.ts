import type {
  ISearchService,
  ISnippetsService,
  SnippetChanges,
  SnippetCreateInput,
  SnippetExpansionStatus,
  SnippetRecord,
} from 'asyar-sdk/contracts';
import type { ExtensionContext } from 'asyar-sdk/view';

export type Snippet = SnippetRecord;

let snippetsApi: ISnippetsService | null = null;
let searchApi: ISearchService | null = null;

export function initializeSnippetServices(context: ExtensionContext): void {
  snippetsApi = context.getService<ISnippetsService>('snippets');
  searchApi = context.getService<ISearchService>('search');
}

export function getSnippetsApi(): ISnippetsService | null {
  return snippetsApi;
}

export function getSearchApi(): ISearchService | null {
  return searchApi;
}

class SnippetStoreClass {
  snippets = $state<Snippet[]>([]);
  private initialized = false;
  private unsubscribeChanged: (() => void) | null = null;
  private initPromise: Promise<void> | null = null;

  private ensureSubscription(): void {
    if (this.unsubscribeChanged || !snippetsApi) return;
    this.unsubscribeChanged = snippetsApi.onChanged(() => {
      void this.reload();
    });
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) {
      await this.initPromise;
      return;
    }
    this.initPromise = (async () => {
      this.ensureSubscription();
      try {
        const data = await snippetsApi?.getAll();
        this.snippets = data ?? [];
        this.initialized = true;
      } catch {
        // Keep empty default until next reload
      } finally {
        this.initPromise = null;
      }
    })();
    await this.initPromise;
  }

  async reload(): Promise<void> {
    this.initialized = false;
    this.initPromise = null;
    await this.init();
  }

  getAll(): Snippet[] {
    return this.snippets;
  }

  async create(input: SnippetCreateInput): Promise<Snippet> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    const plain = JSON.parse(JSON.stringify(input)) as SnippetCreateInput;
    const created = await snippetsApi.create(plain);
    this.snippets = [...this.snippets.filter((s) => s.id !== created.id), created];
    return created;
  }

  async update(id: string, changes: SnippetChanges): Promise<Snippet | null> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    const plain = JSON.parse(JSON.stringify(changes)) as SnippetChanges;
    const updated = await snippetsApi.update(id, plain);
    if (updated) {
      this.snippets = this.snippets.map((s) => (s.id === id ? updated : s));
    }
    return updated;
  }

  async remove(id: string): Promise<void> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    this.snippets = this.snippets.filter((s) => s.id !== id);
    await snippetsApi.remove(id);
  }

  async togglePin(id: string): Promise<void> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    this.snippets = this.snippets.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s));
    await snippetsApi.togglePin(id);
  }

  async togglePrivate(id: string): Promise<void> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    this.snippets = this.snippets.map((s) => (s.id === id ? { ...s, isPrivate: !s.isPrivate } : s));
    await snippetsApi.togglePrivate(id);
  }

  async clearAll(): Promise<void> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    this.snippets = [];
    await snippetsApi.clearAll();
  }

  async paste(expansion: string): Promise<void> {
    if (!snippetsApi) throw new Error('Snippets service not initialized');
    await snippetsApi.paste(expansion);
  }

  async getStatus(): Promise<SnippetExpansionStatus> {
    if (!snippetsApi) return { permissionGranted: true, expansionEnabled: true };
    return snippetsApi.getStatus();
  }

  async setExpansionEnabled(enabled: boolean): Promise<{ ok: boolean; error?: string }> {
    if (!snippetsApi) return { ok: false, error: 'Snippets service not initialized' };
    return snippetsApi.setExpansionEnabled(enabled);
  }

  async openAccessibilityPreferences(): Promise<void> {
    await snippetsApi?.openAccessibilityPreferences();
  }

  async consumeCreatePrefill(): Promise<string | null> {
    if (!snippetsApi) return null;
    return snippetsApi.consumeCreatePrefill();
  }

  dispose(): void {
    this.unsubscribeChanged?.();
    this.unsubscribeChanged = null;
  }
}

export const snippetStore = new SnippetStoreClass();

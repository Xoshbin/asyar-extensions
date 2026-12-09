import type {
  IPortalsService,
  PortalCreateInput,
  PortalImportDialogResult,
  PortalImportItem,
  PortalImportResult,
  PortalOpenOptions,
  PortalRecord,
  PortalUpdateChanges,
} from 'asyar-sdk/contracts';
import type { ExtensionContext } from 'asyar-sdk/view';

let portalsService: IPortalsService | null = null;

function requirePortals(): IPortalsService {
  if (!portalsService) {
    throw new Error('[portalsStore] Not initialized — call initializePortalServices() first.');
  }
  return portalsService;
}

/** Unwrap Svelte 5 $state proxies before sending over postMessage (structuredClone). */
function toPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function initializePortalServices(context: ExtensionContext): void {
  portalsService = context.getService<IPortalsService>('portals');
}

class PortalStoreClass {
  portals = $state<PortalRecord[]>([]);
  loading = $state(false);
  #initialized = false;
  #unsubChanged: (() => void) | null = null;

  async init(): Promise<void> {
    if (this.#initialized) return;
    this.#initialized = true;
    await this.refresh();
    if (!this.#unsubChanged && portalsService) {
      this.#unsubChanged = portalsService.onChanged(() => {
        void this.refresh();
      });
    }
  }

  async refresh(): Promise<void> {
    const svc = requirePortals();
    this.loading = true;
    try {
      this.portals = await svc.getAll();
    } finally {
      this.loading = false;
    }
  }

  dispose(): void {
    this.#unsubChanged?.();
    this.#unsubChanged = null;
    this.#initialized = false;
  }

  getAll(): PortalRecord[] {
    return this.portals;
  }

  getById(id: string): PortalRecord | undefined {
    return this.portals.find((p) => p.id === id);
  }

  getAllTags(): string[] {
    const tags = new Set<string>();
    for (const p of this.portals) {
      if (p.tags) {
        for (const tag of p.tags) {
          const trimmed = tag.trim();
          if (trimmed) tags.add(trimmed);
        }
      }
    }
    return [...tags].sort((a, b) => a.localeCompare(b));
  }

  async create(input: PortalCreateInput): Promise<PortalRecord> {
    const created = await requirePortals().create(toPlain(input));
    await this.refresh();
    return created;
  }

  async update(id: string, changes: PortalUpdateChanges): Promise<PortalRecord | null> {
    const updated = await requirePortals().update(id, toPlain(changes));
    await this.refresh();
    return updated;
  }

  async remove(id: string): Promise<void> {
    await requirePortals().remove(id);
    await this.refresh();
  }

  async togglePin(id: string): Promise<void> {
    await requirePortals().togglePin(id);
    await this.refresh();
  }

  async toggleHiddenInRootSearch(id: string): Promise<void> {
    await requirePortals().toggleHiddenInRootSearch(id);
    await this.refresh();
  }

  async importPortals(items: PortalImportItem[]): Promise<PortalImportResult> {
    const res = await requirePortals().importPortals(toPlain(items));
    await this.refresh();
    return res;
  }

  async importFromJsonDialog(): Promise<PortalImportDialogResult> {
    const res = await requirePortals().importFromJsonDialog();
    await this.refresh();
    return res;
  }

  async open(id: string, opts?: PortalOpenOptions): Promise<void> {
    await requirePortals().open(id, opts ? toPlain(opts) : undefined);
    await this.refresh();
  }

  async fetchFavicon(url: string): Promise<string | null> {
    return requirePortals().fetchFavicon(url);
  }

  async pickPath(kind: 'file' | 'json'): Promise<string | null> {
    return requirePortals().pickPath(kind);
  }
}

export const portalStore = new PortalStoreClass();

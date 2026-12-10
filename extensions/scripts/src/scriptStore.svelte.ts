import type { IScriptsService, ScannedScript, ScriptScanIssue } from 'asyar-sdk/contracts';
import type { ExtensionContext } from 'asyar-sdk/view';

let scriptsApi: IScriptsService | null = null;

export function initializeScriptServices(context: ExtensionContext): void {
  scriptsApi = context.getService<IScriptsService>('scripts');
}

function getApi(): IScriptsService {
  if (!scriptsApi) {
    throw new Error('Scripts services not initialized');
  }
  return scriptsApi;
}

export class ScriptStore {
  scripts = $state<ScannedScript[]>([]);
  issues = $state<ScriptScanIssue[]>([]);
  directories = $state<string[]>([]);
  searchQuery = $state('');
  selectedEntryId = $state<string | null>(null);
  loading = $state(false);

  private unsubChanged: (() => void) | null = null;

  filteredScripts = $derived.by(() => {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.scripts;
    return this.scripts.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        s.fileName.toLowerCase().includes(q) ||
        s.directoryPath.toLowerCase().includes(q),
    );
  });

  filteredIssues = $derived.by(() => {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.issues;
    return this.issues.filter(
      (i) =>
        i.fileName.toLowerCase().includes(q) ||
        i.message.toLowerCase().includes(q) ||
        i.directoryPath.toLowerCase().includes(q),
    );
  });

  selectedScript = $derived.by((): ScannedScript | undefined => {
    if (!this.selectedEntryId?.startsWith('script:')) return undefined;
    const id = this.selectedEntryId.slice('script:'.length);
    return this.filteredScripts.find((s) => s.dynamicId === id);
  });

  selectedIssue = $derived.by((): ScriptScanIssue | undefined => {
    if (!this.selectedEntryId?.startsWith('issue:')) return undefined;
    const path = this.selectedEntryId.slice('issue:'.length);
    return this.filteredIssues.find((i) => i.absolutePath === path);
  });

  selectedPath = $derived.by(
    (): string | undefined => this.selectedScript?.absolutePath ?? this.selectedIssue?.absolutePath,
  );

  async init(): Promise<void> {
    const api = getApi();
    this.unsubChanged?.();
    this.unsubChanged = api.onChanged(() => {
      void this.refresh();
    });
    await this.refresh();
  }

  dispose(): void {
    this.unsubChanged?.();
    this.unsubChanged = null;
  }

  async refresh(): Promise<void> {
    const api = getApi();
    this.loading = true;
    try {
      const [report, dirs] = await Promise.all([api.getAll(), api.listDirectories()]);
      this.scripts = report.scripts;
      this.issues = report.issues;
      this.directories = dirs;
      this.reconcileSelection();
    } finally {
      this.loading = false;
    }
  }

  setSearch(query: string): void {
    this.searchQuery = query;
    this.reconcileSelection();
  }

  selectEntry(id: string): void {
    if (this.entryIds().includes(id)) {
      this.selectedEntryId = id;
    }
  }

  moveSelection(direction: 1 | -1): void {
    const ids = this.entryIds();
    if (ids.length === 0) {
      this.selectedEntryId = null;
      return;
    }
    const currentIndex = this.selectedEntryId ? ids.indexOf(this.selectedEntryId) : -1;
    const nextIndex =
      currentIndex === -1
        ? direction === 1
          ? 0
          : ids.length - 1
        : Math.max(0, Math.min(ids.length - 1, currentIndex + direction));
    this.selectedEntryId = ids[nextIndex];
  }

  async rescan(): Promise<void> {
    const api = getApi();
    const report = await api.rescan();
    this.scripts = report.scripts;
    this.issues = report.issues;
    this.directories = await api.listDirectories();
    this.reconcileSelection();
  }

  async addDirectory(): Promise<boolean> {
    const api = getApi();
    const path = await api.pickDirectory();
    if (!path) return false;
    await api.addDirectory(path);
    await this.refresh();
    return true;
  }

  async removeDirectory(path: string): Promise<void> {
    await getApi().removeDirectory(path);
    await this.refresh();
  }

  async makeSelectedExecutable(): Promise<void> {
    const issue = this.selectedIssue;
    if (issue?.fix !== 'makeExecutable') return;
    await getApi().makeExecutable(issue.absolutePath);
    await this.refresh();
  }

  async runSelected(): Promise<void> {
    const script = this.selectedScript;
    if (!script) return;
    await getApi().run(script.dynamicId);
  }

  private entryIds(): string[] {
    return [
      ...this.filteredScripts.map((s) => `script:${s.dynamicId}`),
      ...this.filteredIssues.map((i) => `issue:${i.absolutePath}`),
    ];
  }

  private reconcileSelection(): void {
    const ids = this.entryIds();
    if (!this.selectedEntryId || !ids.includes(this.selectedEntryId)) {
      this.selectedEntryId = ids[0] ?? null;
    }
  }
}

export const scriptStore = new ScriptStore();

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IScriptsService, ScannedScript, ScriptScanIssue } from 'asyar-sdk/contracts';
import { initializeScriptServices, ScriptStore } from './scriptStore.svelte';

const mockScript: ScannedScript = {
  absolutePath: '/Users/me/scripts/deploy.sh',
  directoryPath: '/Users/me/scripts',
  fileName: 'deploy.sh',
  displayName: 'Deploy',
  dynamicId: 'dyn-1',
  header: {
    title: 'Deploy',
    icon: null,
    arguments: [],
    mode: 'compact',
    refreshTimeSeconds: null,
    refreshTimeClamped: false,
  },
  executable: true,
};

const mockIssue: ScriptScanIssue = {
  absolutePath: '/Users/me/scripts/broken.sh',
  directoryPath: '/Users/me/scripts',
  fileName: 'broken.sh',
  reason: 'notExecutable',
  message: 'Script is not executable',
  fix: 'makeExecutable',
};

describe('ScriptStore', () => {
  let store: ScriptStore;
  let api: IScriptsService;
  let onChangedCb: (() => void) | null;

  beforeEach(() => {
    onChangedCb = null;
    api = {
      getAll: vi.fn(async () => ({ scripts: [mockScript], issues: [mockIssue] })),
      listDirectories: vi.fn(async () => ['/Users/me/scripts']),
      onChanged: vi.fn((cb) => {
        onChangedCb = cb;
        return () => {
          onChangedCb = null;
        };
      }),
      pickDirectory: vi.fn(async () => '/Users/me/more-scripts'),
      addDirectory: vi.fn(async () => {}),
      removeDirectory: vi.fn(async () => {}),
      rescan: vi.fn(async () => ({ scripts: [mockScript], issues: [] })),
      makeExecutable: vi.fn(async () => {}),
      run: vi.fn(async () => {}),
    };
    initializeScriptServices({
      getService: () => api,
    } as never);
    store = new ScriptStore();
  });

  it('loads scripts and issues and selects the first entry on init', async () => {
    await store.init();
    expect(store.scripts).toEqual([mockScript]);
    expect(store.issues).toEqual([mockIssue]);
    expect(store.selectedEntryId).toBe('script:dyn-1');
    expect(store.selectedScript).toEqual(mockScript);
  });

  it('filters scripts and issues by search query and moves selection', async () => {
    await store.init();
    store.moveSelection(1);
    expect(store.selectedEntryId).toBe(`issue:${mockIssue.absolutePath}`);
    expect(store.selectedIssue).toEqual(mockIssue);

    store.setSearch('deploy');
    expect(store.filteredScripts).toEqual([mockScript]);
    expect(store.filteredIssues).toEqual([]);
    expect(store.selectedEntryId).toBe('script:dyn-1');
  });

  it('runs selected script, repairs executable, and adds directory', async () => {
    await store.init();
    await store.runSelected();
    expect(api.run).toHaveBeenCalledWith('dyn-1');

    store.moveSelection(1);
    await store.makeSelectedExecutable();
    expect(api.makeExecutable).toHaveBeenCalledWith(mockIssue.absolutePath);

    const added = await store.addDirectory();
    expect(added).toBe(true);
    expect(api.addDirectory).toHaveBeenCalledWith('/Users/me/more-scripts');
  });

  it('refreshes when onChanged fires and unsubscribes on dispose', async () => {
    await store.init();
    expect(onChangedCb).toBeTruthy();
    onChangedCb?.();
    await Promise.resolve();
    expect(api.getAll).toHaveBeenCalledTimes(2);
    store.dispose();
    expect(onChangedCb).toBeNull();
  });
});

<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    ActionContext,
    onSearch,
    onKey,
    searchBarAccessory,
    type ExtensionContext,
  } from 'asyar-sdk/view';
  import type {
    IFeedbackService,
    IOpenerService,
    IShellService,
  } from 'asyar-sdk/contracts';
  import {
    getFormulaeUrl,
    getInstalledPackages,
    getOutdatedPackages,
    installPackage,
    loadBrewCatalog,
    pinPackage,
    resolveBrewBinary,
    searchPackages,
    uninstallPackage,
    upgradePackages,
    type BrewCatalog,
    type BrewPackage,
    type OutdatedPackage,
    type PackageKind,
  } from './brew';
  import { MemoryLocalCache } from './cache';
  import type { BrewTab } from './view';

  interface Props {
    context: ExtensionContext;
    initialTab: BrewTab;
  }

  let { context, initialTab }: Props = $props();

  const shell = context.getService<IShellService>('shell');
  const feedback = context.getService<IFeedbackService>('feedback');
  const opener = context.getService<IOpenerService>('opener');

  let activeTab = $state<BrewTab>(initialTab);
  let searchQuery = $state('');
  let kindFilter = $state<'all' | PackageKind | 'pinned'>('all');

  let brewBin = $state<string | null>(null);
  let brewError = $state<string | null>(null);
  let brewCatalog: BrewCatalog | null = null;
  let catalogPromise: Promise<BrewCatalog> | null = null;

  const installedCache = new MemoryLocalCache<BrewPackage[]>('asyar-brew:installed:v1');
  const outdatedCache = new MemoryLocalCache<OutdatedPackage[]>('asyar-brew:outdated:v1');

  let loadingSearch = $state(false);
  let loadingInstalled = $state(false);
  let loadingOutdated = $state(false);
  let loading = $derived(
    activeTab === 'search'
      ? loadingSearch
      : activeTab === 'installed'
        ? loadingInstalled
        : loadingOutdated,
  );
  let busyMessage = $state<string | null>(null);
  let outputLines = $state<string[]>([]);

  let searchResults = $state<BrewPackage[]>([]);
  let installedPackages = $state<BrewPackage[]>([]);
  let outdatedPackages = $state<OutdatedPackage[]>([]);
  let selectedOutdatedNames = $state<Set<string>>(new Set());

  let installedPromise: Promise<void> | null = null;
  let outdatedPromise: Promise<void> | null = null;

  let selectedIndex = $state(0);
  let showDependencies = $state(true);
  let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let searchSeq = 0;

  let unsubSearch: (() => void) | null = null;
  let unsubKey: (() => void) | null = null;
  let unsubAccessory: (() => void) | null = null;

  // Filtered lists per tab
  let filteredInstalled = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return installedPackages.filter((pkg) => {
      if (kindFilter === 'formula' && pkg.kind !== 'formula') return false;
      if (kindFilter === 'cask' && pkg.kind !== 'cask') return false;
      if (kindFilter === 'pinned' && !pkg.pinned) return false;
      if (!q) return true;
      return (
        pkg.name.toLowerCase().includes(q) ||
        pkg.fullName.toLowerCase().includes(q) ||
        pkg.desc.toLowerCase().includes(q)
      );
    });
  });

  let filteredOutdated = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return outdatedPackages.filter((pkg) => {
      if (kindFilter === 'formula' && pkg.kind !== 'formula') return false;
      if (kindFilter === 'cask' && pkg.kind !== 'cask') return false;
      if (!q) return true;
      return pkg.name.toLowerCase().includes(q);
    });
  });

  let filteredSearch = $derived.by(() => {
    if (kindFilter === 'formula') return searchResults.filter((p) => p.kind === 'formula');
    if (kindFilter === 'cask') return searchResults.filter((p) => p.kind === 'cask');
    return searchResults;
  });

  let activePackageList = $derived.by((): BrewPackage[] => {
    if (activeTab === 'search') return filteredSearch;
    if (activeTab === 'installed') return filteredInstalled;
    return [];
  });

  let formulaItems = $derived(activePackageList.filter((p) => p.kind === 'formula'));
  let caskItems = $derived(activePackageList.filter((p) => p.kind === 'cask'));
  let orderedPackages = $derived([...formulaItems, ...caskItems]);

  let currentListLength = $derived.by(() => {
    if (activeTab === 'outdated') return filteredOutdated.length;
    return orderedPackages.length;
  });

  let selectedPackage = $derived.by((): BrewPackage | null => {
    if (activeTab === 'outdated') return null;
    return orderedPackages[selectedIndex] ?? null;
  });

  let selectedOutdated = $derived.by((): OutdatedPackage | null => {
    if (activeTab !== 'outdated') return null;
    return filteredOutdated[selectedIndex] ?? null;
  });

  let selectableOutdated = $derived(filteredOutdated.filter((p) => !p.pinned));

  let allSelectableOutdatedSelected = $derived(
    selectableOutdated.length > 0 &&
      selectableOutdated.every((p) => selectedOutdatedNames.has(p.name)),
  );

  async function ensureBrew(): Promise<string> {
    if (brewBin) return brewBin;
    const preferred = context.preferences.values.brewPath as string | undefined;
    const resolved = await resolveBrewBinary(shell, preferred);
    brewBin = resolved;
    return resolved;
  }

  function invalidatePackageCaches() {
    installedCache.invalidate();
    outdatedCache.invalidate();
  }

  async function loadInstalled(options?: { force?: boolean }) {
    const force = options?.force ?? false;
    const cached = force ? null : installedCache.get();

    if (cached) {
      installedPackages = cached.data;
      if (!cached.stale) {
        return;
      }
    }

    if (installedPromise) {
      return installedPromise;
    }

    const showSpinner = force || !cached;
    if (showSpinner) loadingInstalled = true;
    brewError = null;

    installedPromise = (async () => {
      try {
        const bin = await ensureBrew();
        const items = await getInstalledPackages(shell, bin);
        installedCache.set(items);
        installedPackages = items;
        if (showSpinner && activeTab === 'installed') {
          selectedIndex = 0;
        }
      } catch (err) {
        if (showSpinner || activeTab === 'installed') {
          brewError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (showSpinner) loadingInstalled = false;
        installedPromise = null;
      }
    })();

    return installedPromise;
  }

  async function loadOutdated(options?: { force?: boolean }) {
    const force = options?.force ?? false;
    const cached = force ? null : outdatedCache.get();

    if (cached) {
      const hadData = outdatedPackages.length > 0;
      outdatedPackages = cached.data;
      if (!hadData) {
        selectedOutdatedNames = new Set(cached.data.filter((i) => !i.pinned).map((i) => i.name));
      }
      if (!cached.stale) {
        return;
      }
    }

    if (outdatedPromise) {
      return outdatedPromise;
    }

    const showSpinner = force || !cached;
    if (showSpinner) loadingOutdated = true;
    brewError = null;

    outdatedPromise = (async () => {
      try {
        const bin = await ensureBrew();
        const items = await getOutdatedPackages(shell, bin);
        outdatedCache.set(items);
        outdatedPackages = items;
        // Default select all unpinned outdated packages (matches `brew upgrade`)
        selectedOutdatedNames = new Set(items.filter((i) => !i.pinned).map((i) => i.name));
        if (showSpinner && activeTab === 'outdated') {
          selectedIndex = 0;
        }
      } catch (err) {
        if (showSpinner || activeTab === 'outdated') {
          brewError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (showSpinner) loadingOutdated = false;
        outdatedPromise = null;
      }
    })();

    return outdatedPromise;
  }

  async function ensureCatalog(bin: string): Promise<BrewCatalog> {
    if (brewCatalog) return brewCatalog;
    if (!catalogPromise) {
      catalogPromise = loadBrewCatalog(shell, bin)
        .then((cat) => {
          brewCatalog = cat;
          return cat;
        })
        .finally(() => {
          catalogPromise = null;
        });
    }
    return catalogPromise;
  }

  async function runSearch(query: string) {
    const trimmed = query.trim();
    if (!trimmed) {
      searchResults = [];
      loadingSearch = false;
      return;
    }

    const seq = ++searchSeq;
    loadingSearch = true;
    brewError = null;
    try {
      const bin = await ensureBrew();
      const catalog = await ensureCatalog(bin);
      const kind = kindFilter === 'formula' || kindFilter === 'cask' ? kindFilter : 'all';
      const results = await searchPackages(shell, bin, trimmed, kind, catalog);
      if (seq !== searchSeq) return;
      searchResults = results;
      const lower = trimmed.toLowerCase();
      const hyphenated = lower.replace(/\s+/g, '-');
      const exactIdx = results.findIndex(
        (p) =>
          p.name.toLowerCase() === lower ||
          p.name.toLowerCase() === hyphenated ||
          p.displayName.toLowerCase() === lower,
      );
      selectedIndex = exactIdx >= 0 ? exactIdx : 0;
    } catch (err) {
      if (seq !== searchSeq) return;
      brewError = err instanceof Error ? err.message : String(err);
    } finally {
      if (seq === searchSeq) loadingSearch = false;
    }
  }

  function scheduleSearch(query: string) {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (!query.trim()) {
      searchResults = [];
      loadingSearch = false;
      return;
    }
    loadingSearch = true;
    searchDebounceTimer = setTimeout(() => {
      void runSearch(query);
    }, 280);
  }

  function switchTab(tab: BrewTab) {
    activeTab = tab;
    selectedIndex = 0;
    kindFilter = 'all';
    updateAccessoryOptions(tab);

    if (tab === 'installed') {
      void loadInstalled();
    } else if (tab === 'outdated') {
      void loadOutdated();
    } else if (searchQuery.trim()) {
      void runSearch(searchQuery);
    }
  }

  function handleSearchInput(value: string) {
    searchQuery = value;
    selectedIndex = 0;
    if (activeTab === 'search') {
      scheduleSearch(value);
    }
  }

  function handleListKey(key: string): boolean {
    if (key === 'ArrowDown') {
      if (currentListLength > 0) {
        selectedIndex = (selectedIndex + 1) % currentListLength;
      }
      return true;
    }
    if (key === 'ArrowUp') {
      if (currentListLength > 0) {
        selectedIndex = (selectedIndex - 1 + currentListLength) % currentListLength;
      }
      return true;
    }
    if (key === 'Enter') {
      if (activeTab === 'outdated' && selectedOutdated) {
        toggleOutdatedSelection(selectedOutdated.name);
      } else if (selectedPackage && !selectedPackage.installed) {
        void handleInstall(selectedPackage);
      } else if (selectedPackage?.outdated) {
        void handleUpgrade([selectedPackage.name]);
      }
      return true;
    }
    return false;
  }

  function updateAccessoryOptions(tab: BrewTab) {
    if (tab === 'installed') {
      void searchBarAccessory.set({
        value: 'all',
        options: [
          { value: 'all', title: 'All' },
          { value: 'formula', title: 'Formulae' },
          { value: 'cask', title: 'Casks' },
          { value: 'pinned', title: 'Pinned' },
        ],
      });
    } else {
      void searchBarAccessory.set({
        value: 'all',
        options: [
          { value: 'all', title: 'All' },
          { value: 'formula', title: 'Formulae' },
          { value: 'cask', title: 'Casks' },
        ],
      });
    }
  }

  function pushOutput(line: string) {
    outputLines = [...outputLines.slice(-80), line];
  }

  async function handleInstall(pkg: BrewPackage) {
    if (busyMessage) return;
    busyMessage = `Installing ${pkg.name}...`;
    outputLines = [];
    try {
      const bin = await ensureBrew();
      const res = await installPackage(shell, bin, pkg.name, pkg.kind, pushOutput);
      if (res.exitCode === 0) {
        await feedback.report({
          kind: 'brew:install',
          severity: 'success',
          retryable: false,
          developerDetail: `Installed ${pkg.name}`,
        });
        invalidatePackageCaches();
        await refreshCurrentTab();
      } else {
        throw new Error(res.stderr.trim() || `brew install exited with ${res.exitCode}`);
      }
    } catch (err) {
      await feedback.report({
        kind: 'brew:install',
        severity: 'error',
        retryable: true,
        developerDetail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      busyMessage = null;
    }
  }

  async function handleUninstall(pkg: BrewPackage) {
    if (busyMessage) return;
    const confirmed = await feedback.confirmAlert({
      title: `Uninstall ${pkg.name}?`,
      message: `This will remove ${pkg.name} (${pkg.kind}) from your system.`,
      confirmText: 'Uninstall',
      variant: 'danger',
    });
    if (!confirmed) return;

    busyMessage = `Uninstalling ${pkg.name}...`;
    outputLines = [];
    try {
      const bin = await ensureBrew();
      const res = await uninstallPackage(shell, bin, pkg.name, pkg.kind, pushOutput);
      if (res.exitCode === 0) {
        await feedback.report({
          kind: 'brew:uninstall',
          severity: 'success',
          retryable: false,
          developerDetail: `Uninstalled ${pkg.name}`,
        });
        invalidatePackageCaches();
        await refreshCurrentTab();
      } else {
        throw new Error(res.stderr.trim() || `brew uninstall exited with ${res.exitCode}`);
      }
    } catch (err) {
      await feedback.report({
        kind: 'brew:uninstall',
        severity: 'error',
        retryable: true,
        developerDetail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      busyMessage = null;
    }
  }

  async function handleTogglePin(pkg: BrewPackage) {
    if (busyMessage || pkg.kind !== 'formula') return;
    const nextPin = !pkg.pinned;
    busyMessage = `${nextPin ? 'Pinning' : 'Unpinning'} ${pkg.name}...`;
    try {
      const bin = await ensureBrew();
      const res = await pinPackage(shell, bin, pkg.name, nextPin);
      if (res.exitCode === 0) {
        invalidatePackageCaches();
        await refreshCurrentTab();
      } else {
        throw new Error(res.stderr.trim() || `brew ${nextPin ? 'pin' : 'unpin'} failed`);
      }
    } catch (err) {
      await feedback.report({
        kind: 'brew:pin',
        severity: 'error',
        retryable: true,
        developerDetail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      busyMessage = null;
    }
  }

  async function handleUpgrade(names?: string[]) {
    if (busyMessage) return;
    const targets = names ?? Array.from(selectedOutdatedNames);
    if (targets.length === 0) return;

    busyMessage =
      targets.length === 1
        ? `Upgrading ${targets[0]}...`
        : `Upgrading ${targets.length} packages...`;
    outputLines = [];
    try {
      const bin = await ensureBrew();
      const res = await upgradePackages(shell, bin, targets, pushOutput);
      if (res.exitCode === 0) {
        await feedback.report({
          kind: 'brew:upgrade',
          severity: 'success',
          retryable: false,
          developerDetail: `Upgraded ${targets.length} package${targets.length === 1 ? '' : 's'}`,
        });
        invalidatePackageCaches();
        await refreshCurrentTab();
      } else {
        throw new Error(res.stderr.trim() || `brew upgrade exited with ${res.exitCode}`);
      }
    } catch (err) {
      await feedback.report({
        kind: 'brew:upgrade',
        severity: 'error',
        retryable: true,
        developerDetail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      busyMessage = null;
    }
  }

  async function refreshCurrentTab() {
    if (activeTab === 'installed') {
      await loadInstalled({ force: true });
    } else if (activeTab === 'outdated') {
      await loadOutdated({ force: true });
    } else {
      brewCatalog = null;
      if (searchQuery.trim()) {
        await runSearch(searchQuery);
      }
    }
  }

  function toggleOutdatedSelection(name: string) {
    const next = new Set(selectedOutdatedNames);
    if (next.has(name)) {
      next.delete(name);
    } else {
      next.add(name);
    }
    selectedOutdatedNames = next;
  }

  function toggleSelectAllOutdated() {
    const next = new Set(selectedOutdatedNames);
    if (allSelectableOutdatedSelected) {
      for (const pkg of selectableOutdated) {
        next.delete(pkg.name);
      }
    } else {
      for (const pkg of selectableOutdated) {
        next.add(pkg.name);
      }
    }
    selectedOutdatedNames = next;
  }

  async function copyText(text: string, label: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      await feedback.report({
        kind: 'brew:copy',
        severity: 'info',
        retryable: false,
        developerDetail: `Copied ${label}`,
      });
    } catch {
      // Clipboard API may be restricted in some contexts
    }
  }

  async function copyInstallCommand(name: string, kind: PackageKind) {
    const cmd = kind === 'cask' ? `brew install --cask ${name}` : `brew install ${name}`;
    await copyText(cmd, cmd);
  }

  function openHomepage(url: string) {
    if (!url) return;
    void opener.openUrl(url);
  }

  const REGISTERED_ACTION_IDS = [
    'brew:primary',
    'brew:pin',
    'brew:toggle-deps',
    'brew:open-formula',
    'brew:copy-formula-url',
    'brew:open-homepage',
    'brew:copy-homepage-url',
    'brew:copy-install',
    'brew:uninstall',
  ];

  function clearRegisteredActions() {
    for (const id of REGISTERED_ACTION_IDS) {
      context.unregisterAction(id);
    }
  }

  $effect(() => {
    const pkg = selectedPackage;
    const outdated = selectedOutdated;
    clearRegisteredActions();

    if (outdated) {
      context.registerAction({
        id: 'brew:primary',
        title: 'Upgrade',
        icon: 'icon:arrow-up-circle',
        context: ActionContext.EXTENSION_VIEW,
        primary: true,
        disabled: outdated.pinned,
        shortcut: 'Mod+Shift+U',
        execute: () => void handleUpgrade([outdated.name]),
      });

      const fUrl = getFormulaeUrl(outdated.name, outdated.kind);
      context.registerAction({
        id: 'brew:open-formula',
        title: outdated.kind === 'cask' ? 'Open Cask' : 'Open Formula',
        icon: 'icon:globe',
        context: ActionContext.EXTENSION_VIEW,
        shortcut: 'Mod+O',
        execute: () => openHomepage(fUrl),
      });
      context.registerAction({
        id: 'brew:copy-formula-url',
        title: outdated.kind === 'cask' ? 'Copy Cask URL' : 'Copy Formula URL',
        icon: 'icon:copy',
        context: ActionContext.EXTENSION_VIEW,
        shortcut: 'Mod+Shift+.',
        execute: () => void copyText(fUrl, fUrl),
      });
      return;
    }

    if (!pkg) return;

    if (!pkg.installed) {
      context.registerAction({
        id: 'brew:primary',
        title: 'Install',
        icon: 'icon:download',
        context: ActionContext.EXTENSION_VIEW,
        primary: true,
        execute: () => void handleInstall(pkg),
      });
    } else if (pkg.outdated) {
      context.registerAction({
        id: 'brew:primary',
        title: 'Upgrade',
        icon: 'icon:arrow-up-circle',
        context: ActionContext.EXTENSION_VIEW,
        primary: true,
        disabled: pkg.pinned,
        shortcut: 'Mod+Shift+U',
        execute: () => void handleUpgrade([pkg.name]),
      });
    }

    if (pkg.installed && pkg.kind === 'formula') {
      context.registerAction({
        id: 'brew:pin',
        title: pkg.pinned ? 'Unpin' : 'Pin',
        icon: 'icon:pin',
        context: ActionContext.EXTENSION_VIEW,
        shortcut: 'Mod+Shift+P',
        execute: () => void handleTogglePin(pkg),
      });
    }

    if (pkg.dependencies.length > 0) {
      context.registerAction({
        id: 'brew:toggle-deps',
        title: showDependencies ? 'Hide Dependencies' : 'Show Dependencies',
        icon: 'icon:eye-off',
        context: ActionContext.EXTENSION_VIEW,
        shortcut: 'Mod+D',
        execute: () => {
          showDependencies = !showDependencies;
        },
      });
    }

    const fUrl = getFormulaeUrl(pkg.name, pkg.kind);
    context.registerAction({
      id: 'brew:open-formula',
      title: pkg.kind === 'cask' ? 'Open Cask' : 'Open Formula',
      icon: 'icon:globe',
      context: ActionContext.EXTENSION_VIEW,
      shortcut: 'Mod+O',
      execute: () => openHomepage(fUrl),
    });

    context.registerAction({
      id: 'brew:copy-formula-url',
      title: pkg.kind === 'cask' ? 'Copy Cask URL' : 'Copy Formula URL',
      icon: 'icon:copy',
      context: ActionContext.EXTENSION_VIEW,
      shortcut: 'Mod+Shift+.',
      execute: () => void copyText(fUrl, fUrl),
    });

    if (pkg.homepage) {
      context.registerAction({
        id: 'brew:open-homepage',
        title: 'Open Homepage',
        icon: 'icon:globe',
        context: ActionContext.EXTENSION_VIEW,
        shortcut: 'Mod+Shift+O',
        execute: () => openHomepage(pkg.homepage),
      });
      context.registerAction({
        id: 'brew:copy-homepage-url',
        title: 'Copy Homepage URL',
        icon: 'icon:copy',
        context: ActionContext.EXTENSION_VIEW,
        shortcut: 'Mod+Shift+,',
        execute: () => void copyText(pkg.homepage, pkg.homepage),
      });
    }

    context.registerAction({
      id: 'brew:copy-install',
      title: 'Copy Install Command',
      icon: 'icon:terminal',
      context: ActionContext.EXTENSION_VIEW,
      shortcut: 'Mod+Shift+C',
      execute: () => void copyInstallCommand(pkg.name, pkg.kind),
    });

    if (pkg.installed) {
      context.registerAction({
        id: 'brew:uninstall',
        title: 'Uninstall',
        icon: 'icon:trash',
        context: ActionContext.EXTENSION_VIEW,
        destructive: true,
        execute: () => void handleUninstall(pkg),
      });
    }
  });

  onMount(() => {
    unsubSearch = onSearch((q) => {
      handleSearchInput(q);
    });

    unsubAccessory = searchBarAccessory.onChange((value) => {
      if (value === 'formula' || value === 'cask' || value === 'pinned' || value === 'all') {
        kindFilter = value;
        selectedIndex = 0;
        if (activeTab === 'search' && searchQuery.trim()) {
          void runSearch(searchQuery);
        }
      }
    });

    unsubKey = onKey((ev) => {
      handleListKey(ev.key);
    });

    const cachedInstalled = installedCache.get();
    if (cachedInstalled) {
      installedPackages = cachedInstalled.data;
    }
    const cachedOutdated = outdatedCache.get();
    if (cachedOutdated) {
      outdatedPackages = cachedOutdated.data;
      selectedOutdatedNames = new Set(
        cachedOutdated.data.filter((i) => !i.pinned).map((i) => i.name),
      );
    }

    if (activeTab === 'installed') {
      void loadInstalled();
    } else if (activeTab === 'outdated') {
      void loadOutdated();
    }
  });

  function formatVersionLine(pkg: BrewPackage): string {
    const base = pkg.installedVersion || pkg.version || '—';
    const tags: string[] = [];
    if (pkg.bottled) tags.push('bottled');
    if (pkg.autoUpdates) tags.push('auto-updates');
    if (pkg.installed) tags.push('installed');
    if (pkg.outdated) tags.push('outdated');
    if (pkg.pinned) tags.push('pinned');
    return tags.length > 0 ? `${base} (${tags.join(', ')})` : base;
  }

  onDestroy(() => {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    clearRegisteredActions();
    unsubSearch?.();
    unsubKey?.();
    unsubAccessory?.();
  });
</script>

<div class="brew-root">
  <header class="tab-bar">
    <div class="tabs" role="tablist">
      <button
        class="tab-btn"
        class:active={activeTab === 'search'}
        onclick={() => switchTab('search')}
        role="tab"
        aria-selected={activeTab === 'search'}
      >
        Search
      </button>
      <button
        class="tab-btn"
        class:active={activeTab === 'installed'}
        onclick={() => switchTab('installed')}
        role="tab"
        aria-selected={activeTab === 'installed'}
      >
        Installed
        {#if installedPackages.length > 0}
          <span class="count-pill">{installedPackages.length}</span>
        {/if}
      </button>
      <button
        class="tab-btn"
        class:active={activeTab === 'outdated'}
        onclick={() => switchTab('outdated')}
        role="tab"
        aria-selected={activeTab === 'outdated'}
      >
        Upgrades
        {#if outdatedPackages.length > 0}
          <span class="count-pill warn">{outdatedPackages.length}</span>
        {/if}
      </button>
    </div>

    <div class="header-actions">
      {#if activeTab === 'outdated' && selectableOutdated.length > 0}
        <button
          class="btn ghost"
          disabled={Boolean(busyMessage)}
          onclick={toggleSelectAllOutdated}
        >
          {allSelectableOutdatedSelected ? 'Deselect All' : 'Select All'}
        </button>
      {/if}
      {#if activeTab === 'outdated' && selectedOutdatedNames.size > 0}
        <button
          class="btn primary"
          disabled={Boolean(busyMessage)}
          onclick={() => handleUpgrade()}
        >
          Upgrade Selected ({selectedOutdatedNames.size})
        </button>
      {/if}
      <button
        class="btn ghost"
        disabled={loading || Boolean(busyMessage)}
        onclick={() => refreshCurrentTab()}
        title="Refresh"
      >
        ↻ Refresh
      </button>
    </div>
  </header>

  {#if brewError}
    <div class="banner error">
      <span>{brewError}</span>
      <button class="btn ghost small" onclick={() => refreshCurrentTab()}>Retry</button>
    </div>
  {/if}

  {#if busyMessage}
    <div class="banner progress">
      <div class="progress-head">
        <span class="spinner"></span>
        <strong>{busyMessage}</strong>
      </div>
      {#if outputLines.length > 0}
        <pre class="log-tail">{outputLines.slice(-4).join('\n')}</pre>
      {/if}
    </div>
  {/if}

  <div class="split-body">
    <section class="list-pane" aria-label="Package list">
      {#if loading}
        <div class="empty-state">
          <span class="spinner"></span>
          <p>Running Homebrew...</p>
        </div>
      {:else if activeTab === 'search' || activeTab === 'installed'}
        {#if activeTab === 'search' && !searchQuery.trim()}
          <div class="empty-state">
            <p class="empty-title">Search Homebrew</p>
            <p class="empty-sub">Type in the search bar above to find formulae and casks.</p>
          </div>
        {:else if orderedPackages.length === 0}
          <div class="empty-state">
            <p class="empty-title">
              {activeTab === 'search' ? 'No packages found' : 'No installed packages'}
            </p>
            <p class="empty-sub">
              {activeTab === 'search'
                ? `No formulae or casks matched "${searchQuery}".`
                : 'Try clearing the filter or search query.'}
            </p>
          </div>
        {:else}
          {#if formulaItems.length > 0}
            <div class="section-header">Formulae</div>
            {#each formulaItems as pkg, i (pkg.kind + ':' + pkg.name)}
              <button
                class="list-row"
                class:selected={i === selectedIndex}
                onclick={() => (selectedIndex = i)}
              >
                <div class="row-main">
                  <span
                    class="status-circle"
                    class:installed={pkg.installed && !pkg.outdated}
                    class:outdated={pkg.installed && pkg.outdated}
                    aria-hidden="true"
                  >
                    {#if pkg.installed}✓{/if}
                  </span>
                  <span class="pkg-name">{pkg.name}</span>
                </div>
                {#if pkg.pinned}
                  <span class="badge pinned">Pinned</span>
                {/if}
              </button>
            {/each}
          {/if}

          {#if caskItems.length > 0}
            <div class="section-header">Casks</div>
            {#each caskItems as pkg, i (pkg.kind + ':' + pkg.name)}
              {@const flatIdx = formulaItems.length + i}
              <button
                class="list-row"
                class:selected={flatIdx === selectedIndex}
                onclick={() => (selectedIndex = flatIdx)}
              >
                <div class="row-main">
                  <span
                    class="status-circle"
                    class:installed={pkg.installed && !pkg.outdated}
                    class:outdated={pkg.installed && pkg.outdated}
                    aria-hidden="true"
                  >
                    {#if pkg.installed}✓{/if}
                  </span>
                  <span class="pkg-name">{pkg.displayName}</span>
                </div>
              </button>
            {/each}
          {/if}
        {/if}
      {:else if activeTab === 'outdated'}
        {#if filteredOutdated.length === 0}
          <div class="empty-state">
            <p class="empty-title">Everything is up to date</p>
            <p class="empty-sub">All installed Homebrew formulae and casks are on their latest versions.</p>
          </div>
        {:else}
          {#each filteredOutdated as pkg, i (pkg.kind + ':' + pkg.name)}
            <div
              class="list-row"
              class:selected={i === selectedIndex}
              role="button"
              tabindex="0"
              onclick={() => (selectedIndex = i)}
              onkeydown={(e) => e.key === 'Enter' && (selectedIndex = i)}
            >
              <div class="row-main">
                <input
                  type="checkbox"
                  checked={selectedOutdatedNames.has(pkg.name)}
                  disabled={pkg.pinned}
                  onchange={() => toggleOutdatedSelection(pkg.name)}
                  onclick={(e) => e.stopPropagation()}
                />
                <span class="pkg-name">{pkg.name}</span>
                <span class="badge kind">{pkg.kind}</span>
                {#if pkg.pinned}
                  <span class="badge pinned">Pinned</span>
                {/if}
              </div>
              <span class="row-version">
                {pkg.installedVersions.join(', ')} → {pkg.currentVersion}
              </span>
            </div>
          {/each}
        {/if}
      {/if}
    </section>

    <aside class="detail-pane" aria-label="Package details">
      {#if activeTab === 'outdated' && selectedOutdated}
        <div class="detail-content">
          <div class="detail-header">
            <h2>{selectedOutdated.name}</h2>
            <span class="badge kind">{selectedOutdated.kind}</span>
          </div>

          <dl class="meta-grid">
            <dt>Installed</dt>
            <dd>{selectedOutdated.installedVersions.join(', ') || '—'}</dd>
            <dt>Available</dt>
            <dd>{selectedOutdated.currentVersion}</dd>
            <dt>Pinned</dt>
            <dd>{selectedOutdated.pinned ? 'Yes' : 'No'}</dd>
          </dl>

          <div class="detail-actions">
            <button
              class="btn primary"
              disabled={Boolean(busyMessage) || selectedOutdated.pinned}
              onclick={() => selectedOutdated && handleUpgrade([selectedOutdated.name])}
            >
              Upgrade {selectedOutdated.name}
            </button>
          </div>
        </div>
      {:else if selectedPackage}
        <div class="detail-content">
          <div class="detail-top">
            <div class="detail-header">
              <h2>{selectedPackage.displayName}</h2>
              {#if selectedPackage.pinned}
                <span class="badge pinned">Pinned</span>
              {/if}
            </div>

            {#if selectedPackage.desc}
              <p class="pkg-desc">{selectedPackage.desc}</p>
            {/if}

            {#if selectedPackage.caveats}
              <div class="caveats-block">
                <div class="caveats-title">Caveats</div>
                <div class="caveats-body">{selectedPackage.caveats}</div>
              </div>
            {/if}
          </div>

          <div class="meta-rows">
            {#if selectedPackage.kind === 'cask'}
              <div class="meta-row">
                <span class="meta-label">Id</span>
                <span class="meta-value">{selectedPackage.name}</span>
              </div>
            {/if}

            {#if selectedPackage.homepage}
              <div class="meta-row">
                <span class="meta-label">Homepage</span>
                <button
                  class="meta-link"
                  onclick={() => selectedPackage && openHomepage(selectedPackage.homepage)}
                >
                  {selectedPackage.homepage} ↗
                </button>
              </div>
            {/if}

            {#if selectedPackage.tap}
              <div class="meta-row">
                <span class="meta-label">Tap</span>
                <span class="meta-value">{selectedPackage.tap}</span>
              </div>
            {/if}

            {#if selectedPackage.license}
              <div class="meta-row">
                <span class="meta-label">License</span>
                <span class="meta-value">{selectedPackage.license}</span>
              </div>
            {/if}

            <div class="meta-row">
              <span class="meta-label">Version</span>
              <span class="meta-value">{formatVersionLine(selectedPackage)}</span>
            </div>

            {#if selectedPackage.macosRequirement}
              <div class="meta-row">
                <span class="meta-label">macOS Version</span>
                <span class="meta-value">{selectedPackage.macosRequirement}</span>
              </div>
            {/if}

            {#if selectedPackage.head}
              <div class="meta-row">
                <span class="meta-label">Head</span>
                <span class="meta-value">{selectedPackage.head}</span>
              </div>
            {/if}

            {#if showDependencies && selectedPackage.dependencies.length > 0}
              <div class="meta-row deps-row">
                <span class="meta-label">Dependencies</span>
                <div class="deps-pills">
                  {#each selectedPackage.dependencies as dep (dep)}
                    <span class="dep-pill">{dep}</span>
                  {/each}
                </div>
              </div>
            {/if}
          </div>

          <div class="detail-actions">
            {#if !selectedPackage.installed}
              <button
                class="btn primary"
                disabled={Boolean(busyMessage)}
                onclick={() => selectedPackage && handleInstall(selectedPackage)}
              >
                Install
              </button>
            {:else}
              {#if selectedPackage.outdated}
                <button
                  class="btn primary"
                  disabled={Boolean(busyMessage) || selectedPackage.pinned}
                  onclick={() => selectedPackage && handleUpgrade([selectedPackage.name])}
                >
                  Upgrade
                </button>
              {/if}
              {#if selectedPackage.kind === 'formula'}
                <button
                  class="btn ghost"
                  disabled={Boolean(busyMessage)}
                  onclick={() => selectedPackage && handleTogglePin(selectedPackage)}
                >
                  {selectedPackage.pinned ? 'Unpin' : 'Pin'}
                </button>
              {/if}
              <button
                class="btn danger-ghost"
                disabled={Boolean(busyMessage)}
                onclick={() => selectedPackage && handleUninstall(selectedPackage)}
              >
                Uninstall
              </button>
            {/if}
          </div>
        </div>
      {:else}
        <div class="empty-state">
          <p class="empty-sub">Select a package to view details and actions.</p>
        </div>
      {/if}
    </aside>
  </div>
</div>

<style>
  :global(html, body, #app) {
    margin: 0;
    padding: 0;
    height: 100%;
    width: 100%;
    background: transparent;
    color: var(--text-primary);
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif;
    font-size: 13px;
    overflow: hidden;
  }

  .brew-root {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
  }

  .tab-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--separator);
    gap: 8px;
    flex-shrink: 0;
  }

  .tabs {
    display: flex;
    gap: 4px;
  }

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }

  .tab-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tab-btn.active {
    background: var(--bg-selected);
    border-color: var(--border-color);
    color: var(--text-primary);
  }

  .count-pill {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: var(--radius-full);
    background: var(--bg-tertiary);
    color: var(--text-secondary);
  }

  .count-pill.warn {
    background: color-mix(in srgb, var(--accent-warning) 20%, transparent);
    color: var(--accent-warning);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .banner {
    padding: 8px 12px;
    border-bottom: 1px solid var(--separator);
    font-size: 12px;
    flex-shrink: 0;
  }

  .banner.error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: color-mix(in srgb, var(--accent-danger) 14%, transparent);
    color: var(--accent-danger);
  }

  .banner.progress {
    background: color-mix(in srgb, var(--accent-primary) 10%, transparent);
  }

  .progress-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .log-tail {
    margin: 6px 0 0;
    padding: 6px 8px;
    border-radius: var(--radius-xs);
    background: var(--bg-secondary);
    color: var(--text-secondary);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    white-space: pre-wrap;
    max-height: 70px;
    overflow: hidden;
  }

  .split-body {
    display: grid;
    grid-template-columns: minmax(240px, 44%) 1fr;
    flex: 1;
    min-height: 0;
  }

  .list-pane {
    border-right: 1px solid var(--separator);
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .section-header {
    padding: 6px 10px 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-tertiary);
    letter-spacing: 0.01em;
  }

  .status-circle {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    border: 1.5px solid var(--text-tertiary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 9px;
    font-weight: 700;
    flex-shrink: 0;
    color: transparent;
  }

  .status-circle.installed {
    border-color: var(--accent-success);
    color: var(--accent-success);
  }

  .status-circle.outdated {
    border-color: var(--accent-danger);
    color: var(--accent-danger);
  }

  .list-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    min-height: var(--shell-row-h, 38px);
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: none;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
    box-sizing: border-box;
  }

  .list-row:hover {
    background: var(--bg-hover);
  }

  .list-row.selected {
    background: var(--bg-selected);
  }

  .row-main {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .pkg-name {
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row-version {
    font-size: 11px;
    color: var(--text-tertiary);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .badge {
    font-size: 10px;
    font-weight: 500;
    padding: 1px 5px;
    border-radius: var(--radius-xs);
    text-transform: uppercase;
    letter-spacing: 0.02em;
    flex-shrink: 0;
  }

  .badge.kind {
    background: var(--bg-tertiary);
    color: var(--text-secondary);
  }

  .badge.installed {
    background: color-mix(in srgb, var(--accent-success) 18%, transparent);
    color: var(--accent-success);
  }

  .badge.outdated {
    background: color-mix(in srgb, var(--accent-warning) 20%, transparent);
    color: var(--accent-warning);
  }

  .badge.pinned {
    background: color-mix(in srgb, var(--accent-primary) 20%, transparent);
    color: var(--accent-primary);
  }

  .detail-pane {
    overflow-y: auto;
    padding: 16px 20px;
  }

  .detail-content {
    display: flex;
    flex-direction: column;
    gap: 14px;
    height: 100%;
  }

  .detail-top {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .detail-header {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .detail-header h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .pkg-desc {
    margin: 0;
    color: var(--text-secondary);
    line-height: 1.45;
    font-size: 13px;
  }

  .caveats-block {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 2px;
  }

  .caveats-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .caveats-body {
    font-size: 13px;
    line-height: 1.45;
    color: var(--text-secondary);
    white-space: pre-wrap;
  }

  .meta-rows {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--separator);
    margin-top: auto;
  }

  .meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 8px 0;
    border-bottom: 1px solid var(--separator);
    font-size: 12px;
  }

  .meta-row.deps-row {
    align-items: flex-start;
  }

  .meta-label {
    color: var(--text-tertiary);
    flex-shrink: 0;
  }

  .meta-value {
    color: var(--text-primary);
    text-align: right;
    word-break: break-word;
  }

  .meta-link {
    border: none;
    background: none;
    padding: 0;
    color: var(--text-primary);
    font-size: 12px;
    text-align: right;
    cursor: pointer;
    word-break: break-all;
  }

  .meta-link:hover {
    color: var(--accent-primary);
    text-decoration: underline;
  }

  .deps-pills {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
  }

  .dep-pill {
    padding: 2px 7px;
    border-radius: var(--radius-xs);
    background: color-mix(in srgb, var(--accent-success) 18%, transparent);
    color: var(--accent-success);
    font-size: 11px;
    font-weight: 500;
  }

  .btn.danger-ghost {
    background: transparent;
    color: var(--accent-danger);
    border-color: color-mix(in srgb, var(--accent-danger) 35%, transparent);
  }

  .meta-grid {
    display: grid;
    grid-template-columns: 96px 1fr;
    gap: 6px 12px;
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
  }

  .meta-grid dt {
    color: var(--text-tertiary);
    font-size: 12px;
  }

  .meta-grid dd {
    margin: 0;
    color: var(--text-primary);
    font-size: 12px;
    word-break: break-word;
  }

  .link-btn {
    border: none;
    background: none;
    padding: 0;
    color: var(--accent-primary);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
    text-decoration: underline;
    word-break: break-all;
  }

  .caveats {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--accent-warning) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent-warning) 25%, transparent);
  }

  .caveats strong {
    display: block;
    font-size: 11px;
    text-transform: uppercase;
    color: var(--accent-warning);
    margin-bottom: 4px;
  }

  .caveats pre {
    margin: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    white-space: pre-wrap;
    color: var(--text-secondary);
  }

  .detail-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 4px;
  }

  .btn {
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-color);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn.primary {
    background: var(--accent-primary-fill);
    border-color: transparent;
    color: var(--text-on-accent);
  }

  .btn.danger {
    background: var(--accent-danger-fill);
    border-color: transparent;
    color: var(--text-on-accent);
  }

  .btn.ghost {
    background: transparent;
  }

  .btn.small {
    padding: 3px 8px;
    font-size: 11px;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    text-align: center;
    padding: 24px;
    color: var(--text-secondary);
    gap: 6px;
  }

  .empty-title {
    margin: 0;
    font-weight: 600;
    color: var(--text-primary);
  }

  .empty-sub {
    margin: 0;
    font-size: 12px;
    color: var(--text-tertiary);
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--border-color);
    border-top-color: var(--accent-primary);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
    display: inline-block;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    ActionContext,
    type AppWindowInfo,
    type IActionService,
    type IFeedbackService,
    type IWindowManagementService,
  } from 'asyar-sdk/contracts';
  import type { ExtensionContext } from 'asyar-sdk/view';
  import manifest from '../../manifest.json';

  interface Props {
    context: ExtensionContext;
    windowService: IWindowManagementService;
    feedback: IFeedbackService;
    actions: IActionService;
  }

  let { windowService, feedback, actions }: Props = $props();

  let windows = $state<AppWindowInfo[]>([]);
  let isLoading = $state(true);
  let searchQuery = $state('');
  let selectedIndex = $state(0);
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLDivElement | null>(null);

  let filteredWindows = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return windows;
    return windows.filter(
      (w) =>
        w.title.toLowerCase().includes(q) ||
        w.appName.toLowerCase().includes(q) ||
        (w.appBundleId && w.appBundleId.toLowerCase().includes(q)),
    );
  });

  let selectedWindow = $derived(filteredWindows[selectedIndex] ?? null);

  $effect(() => {
    if (filteredWindows.length === 0) {
      selectedIndex = 0;
    } else if (selectedIndex >= filteredWindows.length) {
      selectedIndex = filteredWindows.length - 1;
    }
  });

  async function refreshWindows() {
    try {
      isLoading = true;
      windows = await windowService.listWindows();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await feedback.showHUD(`Failed to list windows: ${msg}`, { severity: 'error' });
    } finally {
      isLoading = false;
    }
  }

  async function handleFocus(id: string) {
    try {
      await windowService.focusWindow(id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await feedback.showHUD(`Failed to switch window: ${msg}`, { severity: 'error' });
    }
  }

  async function handleClose(id: string) {
    try {
      await windowService.closeWindow(id);
      await refreshWindows();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await feedback.showHUD(`Failed to close window: ${msg}`, { severity: 'error' });
    }
  }

  const ACTION_IDS = [
    'window-layouts:switch-focus',
    'window-layouts:switch-close',
    'window-layouts:switch-refresh',
  ];

  function clearActions() {
    for (const id of ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  $effect(() => {
    clearActions();
    const current = selectedWindow;
    if (current) {
      actions.registerAction({
        id: 'window-layouts:switch-focus',
        title: 'Switch to Window',
        icon: 'icon:arrow-right',
        shortcut: 'Enter',
        primary: true,
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => handleFocus(current.id),
      });
      actions.registerAction({
        id: 'window-layouts:switch-close',
        title: 'Close Window',
        icon: 'icon:x',
        shortcut: 'Control+W',
        destructive: true,
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => handleClose(current.id),
      });
    }
    actions.registerAction({
      id: 'window-layouts:switch-refresh',
      title: 'Refresh Windows',
      icon: 'icon:refresh-cw',
      shortcut: 'Mod+R',
      extensionId: manifest.id,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => refreshWindows(),
    });
    return () => clearActions();
  });

  onMount(() => {
    void refreshWindows();
    searchInputEl?.focus();
  });

  onDestroy(() => {
    clearActions();
  });

  function scrollSelectedIntoView() {
    queueMicrotask(() => {
      const row = listEl?.querySelector('.window-row.selected');
      if (row && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (filteredWindows.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = (selectedIndex + 1) % filteredWindows.length;
      scrollSelectedIntoView();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = (selectedIndex - 1 + filteredWindows.length) % filteredWindows.length;
      scrollSelectedIntoView();
    } else if (e.key === 'Enter' && selectedWindow) {
      e.preventDefault();
      void handleFocus(selectedWindow.id);
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="switch-container">
  <header class="switch-header">
    <input
      bind:this={searchInputEl}
      class="switch-search"
      type="text"
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck={false}
      placeholder="Filter open windows by app or title…"
      bind:value={searchQuery}
    />
    <button type="button" class="refresh-btn" onclick={refreshWindows}>Refresh</button>
  </header>

  {#if isLoading}
    <div class="state-msg">Loading open windows…</div>
  {:else if filteredWindows.length === 0}
    <div class="state-msg">
      {searchQuery.trim() ? 'No matching open windows' : 'No open windows found'}
    </div>
  {:else}
    <div class="window-list" bind:this={listEl} role="listbox" aria-label="Open Windows">
      {#each filteredWindows as win, idx (win.id)}
        <div
          class="window-row"
          class:selected={idx === selectedIndex}
          role="option"
          aria-selected={idx === selectedIndex}
          tabindex="0"
          onclick={() => {
            selectedIndex = idx;
          }}
          ondblclick={() => handleFocus(win.id)}
          onkeydown={(e) => {
            if (e.key === 'Enter') void handleFocus(win.id);
          }}
        >
          {#if win.appIcon}
            <img class="app-icon" src={win.appIcon} alt="" />
          {:else}
            <div class="app-icon placeholder"></div>
          {/if}
          <div class="win-info">
            <div class="win-title">{win.title || win.appName}</div>
            <div class="win-sub">{win.appName}</div>
          </div>
          <div class="win-badges">
            {#if win.isFocused}
              <span class="badge active">Focused</span>
            {/if}
            {#if win.isMinimized}
              <span class="badge">Minimized</span>
            {/if}
            <button
              type="button"
              class="close-btn"
              title="Close Window (Control+W)"
              onclick={(e) => {
                e.stopPropagation();
                void handleClose(win.id);
              }}
            >
              Close
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  :global(html, body, #app) {
    margin: 0;
    padding: 0;
    height: 100%;
    font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, 'Inter', sans-serif);
    color: var(--text-primary, #e5e7eb);
    background: transparent;
  }

  .switch-container {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 14px 16px;
    box-sizing: border-box;
    gap: 10px;
  }

  .switch-header {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .switch-search {
    flex: 1;
    padding: 7px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.14));
    background: var(--bg-secondary, rgba(255, 255, 255, 0.06));
    color: inherit;
    font-size: 13px;
    outline: none;
  }

  .switch-search:focus {
    border-color: var(--accent, #3b82f6);
  }

  .refresh-btn,
  .close-btn {
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.14));
    background: var(--bg-secondary, rgba(255, 255, 255, 0.08));
    color: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .close-btn:hover {
    background: rgba(239, 68, 68, 0.25);
    border-color: rgba(239, 68, 68, 0.5);
  }

  .window-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    overflow-y: auto;
    flex: 1;
  }

  .window-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid transparent;
    cursor: pointer;
  }

  .window-row:hover {
    background: rgba(255, 255, 255, 0.05);
  }

  .window-row.selected {
    border-color: var(--accent, #3b82f6);
    background: rgba(59, 130, 246, 0.15);
  }

  .app-icon {
    width: 24px;
    height: 24px;
    border-radius: 5px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .app-icon.placeholder {
    background: rgba(255, 255, 255, 0.1);
  }

  .win-info {
    flex: 1;
    min-width: 0;
  }

  .win-title {
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .win-sub {
    font-size: 11px;
    color: var(--text-secondary, #9ca3af);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .win-badges {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .badge {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-secondary, #9ca3af);
  }

  .badge.active {
    background: rgba(59, 130, 246, 0.2);
    color: #93c5fd;
  }

  .state-msg {
    text-align: center;
    padding: 40px 20px;
    font-size: 13px;
    color: var(--text-secondary, #9ca3af);
  }
</style>

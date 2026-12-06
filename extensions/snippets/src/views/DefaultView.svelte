<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type IClipboardService,
    type IFeedbackService,
  } from 'asyar-sdk/contracts';
  import { onKey, onSearch, type ExtensionContext } from 'asyar-sdk/view';
  import { snippetStore } from '../snippetStore.svelte';
  import { snippetViewState } from '../snippetViewState.svelte';
  import SnippetFormView from './SnippetFormView.svelte';
  import manifest from '../../manifest.json';

  interface Props {
    context: ExtensionContext;
    extensionId?: string;
  }

  let { context, extensionId = manifest.id }: Props = $props();

  const actions = context.getService<IActionService>('actions');
  const clipboard = context.getService<IClipboardService>('clipboard');
  const feedback = context.getService<IFeedbackService>('feedback');

  let permissionGranted = $state(true);
  let filteredSnippets = $derived(snippetViewState.getFilteredSnippets());
  let selectedIndex = $derived(snippetViewState.selectedIndex);
  let selectedSnippet = $derived(snippetViewState.selectedSnippet);
  let isFormMode = $derived(snippetViewState.mode !== 'browse');

  let listEl: HTMLDivElement | undefined = $state();
  let leftWidth = $state(260);
  let isResizing = $state(false);
  const MIN_LEFT_WIDTH = 200;
  const MAX_LEFT_WIDTH = 500;

  $effect(() => {
    const idx = selectedIndex;
    const container = listEl;
    if (!container || isFormMode) return;
    const row = container.querySelector(`[data-index="${idx}"]`) as HTMLElement | null;
    row?.scrollIntoView({ block: 'nearest' });
  });

  const dateFormat = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  function toast(message: string): void {
    void feedback.report({
      kind: 'manual',
      severity: 'success',
      retryable: false,
      context: { message },
    });
  }

  const SELECTED_ACTION_IDS = [
    `${extensionId}:paste`,
    `${extensionId}:edit`,
    `${extensionId}:delete`,
    `${extensionId}:copy-expansion`,
    `${extensionId}:duplicate`,
    `${extensionId}:pin`,
    `${extensionId}:unpin`,
    `${extensionId}:toggle-private`,
    `${extensionId}:clear-all`,
  ];

  const BROWSE_ACTION_IDS = [
    `${extensionId}:create-empty`,
    `${extensionId}:add`,
    ...SELECTED_ACTION_IDS,
  ];

  function registerBrowseBaseActions(hasSelection: boolean) {
    actions.unregisterAction(`${extensionId}:create-empty`);
    if (!hasSelection) {
      actions.registerAction({
        id: `${extensionId}:create-empty`,
        title: 'Add First Snippet',
        label: 'Add First Snippet',
        icon: 'icon:plus',
        shortcut: 'Enter',
        primary: true,
        description: 'Create your first text expansion snippet',
        category: 'Snippets',
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => {
          snippetViewState.startCreate();
        },
      });
    }
    actions.registerAction({
      id: `${extensionId}:add`,
      title: 'Add Snippet',
      label: 'Add Snippet',
      icon: 'icon:plus',
      shortcut: 'Mod+N',
      description: 'Create a new text expansion snippet',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        snippetViewState.startCreate();
      },
    });
  }

  function unregisterBrowseActions() {
    for (const id of BROWSE_ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  function registerSelectionActions() {
    for (const id of SELECTED_ACTION_IDS) {
      actions.unregisterAction(id);
    }

    const s = snippetViewState.selectedSnippet;
    if (!s) return;

    actions.registerAction({
      id: `${extensionId}:paste`,
      title: 'Paste Snippet',
      label: 'Paste Snippet',
      icon: 'icon:keyboard',
      shortcut: 'Enter',
      primary: true,
      description: 'Paste this snippet into the active app',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) await snippetStore.paste(cur.expansion);
      },
    });

    actions.registerAction({
      id: `${extensionId}:edit`,
      title: 'Edit Snippet',
      label: 'Edit Snippet',
      icon: 'icon:pencil',
      shortcut: 'Mod+E',
      description: 'Edit this snippet',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) snippetViewState.startEdit(cur);
      },
    });

    actions.registerAction({
      id: `${extensionId}:delete`,
      title: 'Delete Snippet',
      label: 'Delete Snippet',
      icon: 'icon:trash',
      shortcut: 'Control+X',
      description: 'Delete this snippet permanently',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      confirm: true,
      destructive: true,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) {
          await snippetStore.remove(cur.id);
          toast('Snippet deleted');
        }
      },
    });

    actions.registerAction({
      id: `${extensionId}:copy-expansion`,
      title: 'Copy Expansion',
      label: 'Copy Expansion',
      icon: 'icon:copy',
      shortcut: 'Mod+Shift+C',
      description: 'Copy snippet expansion text to clipboard',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) {
          await clipboard.writeText(cur.expansion);
          toast('Copied expansion');
        }
      },
    });

    actions.registerAction({
      id: `${extensionId}:duplicate`,
      title: 'Duplicate Snippet',
      label: 'Duplicate Snippet',
      icon: 'icon:layers',
      shortcut: 'Mod+D',
      description: 'Create a duplicate copy of this snippet',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (!cur) return;
        const existing = snippetStore.getAll().map((x) => x.keyword);
        let newKeyword = cur.keyword ? `${cur.keyword}-copy` : '';
        if (newKeyword) {
          let i = 2;
          while (existing.includes(newKeyword)) {
            newKeyword = `${cur.keyword}-copy${i}`;
            i++;
          }
        }
        const dup = await snippetStore.create({
          name: `${cur.name} Copy`,
          keyword: newKeyword,
          expansion: cur.expansion,
          isPrivate: cur.isPrivate,
          createdAt: Date.now(),
        });
        await snippetViewState.selectAfterMutation(dup.id);
        toast('Snippet duplicated');
      },
    });

    actions.registerAction({
      id: s.pinned ? `${extensionId}:unpin` : `${extensionId}:pin`,
      title: s.pinned ? 'Unpin Snippet' : 'Pin Snippet',
      label: s.pinned ? 'Unpin Snippet' : 'Pin Snippet',
      icon: 'icon:pin',
      shortcut: 'Mod+.',
      description: 'Toggle pin status for this snippet',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) await snippetStore.togglePin(cur.id);
      },
    });

    actions.registerAction({
      id: `${extensionId}:toggle-private`,
      title: s.isPrivate ? 'Make Synced' : 'Make Private',
      label: s.isPrivate ? 'Make Synced' : 'Make Private',
      icon: 'icon:lock',
      description: 'Toggle whether this snippet is excluded from cloud sync',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) await snippetStore.togglePrivate(cur.id);
      },
    });

    actions.registerAction({
      id: `${extensionId}:clear-all`,
      title: 'Clear All Snippets',
      label: 'Clear All Snippets',
      icon: 'icon:trash',
      shortcut: 'Control+Shift+X',
      description: 'Delete every snippet',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      confirm: true,
      destructive: true,
      execute: async () => {
        await snippetStore.clearAll();
        snippetViewState.reset();
        toast('All snippets cleared');
      },
    });
  }

  $effect(() => {
    const formActive = isFormMode;
    const selId = selectedSnippet?.id ?? null;
    const selPinned = selectedSnippet?.pinned ?? false;
    const selPrivate = selectedSnippet?.isPrivate ?? false;
    void selPinned;
    void selPrivate;

    untrack(() => {
      if (formActive) {
        unregisterBrowseActions();
      } else {
        registerBrowseBaseActions(Boolean(selId));
        registerSelectionActions();
      }
    });
  });

  function startResize(e: MouseEvent) {
    e.preventDefault();
    isResizing = true;
    const startX = e.clientX;
    const startWidth = leftWidth;

    function onMove(ev: MouseEvent) {
      const next = Math.max(MIN_LEFT_WIDTH, Math.min(MAX_LEFT_WIDTH, startWidth + (ev.clientX - startX)));
      leftWidth = next;
    }

    function onUp() {
      isResizing = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  async function recheckPermission() {
    const status = await snippetStore.getStatus();
    permissionGranted = status.permissionGranted;
    if (permissionGranted && status.expansionEnabled) {
      await snippetStore.setExpansionEnabled(true);
    }
  }

  function handleViewKeydown(e: KeyboardEvent) {
    if (isFormMode) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      snippetViewState.moveSelection(e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      e.stopPropagation();
      snippetViewState.startCreate();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
      const cur = snippetViewState.selectedSnippet;
      if (cur) {
        e.preventDefault();
        e.stopPropagation();
        snippetViewState.startEdit(cur);
      }
    }
  }

  let unsubSearch: (() => void) | null = null;
  let unsubKey: (() => void) | null = null;

  onMount(async () => {
    unsubSearch = onSearch((query) => {
      void snippetViewState.setSearch(query);
    });
    unsubKey = onKey((e) => {
      if (isFormMode) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        snippetViewState.moveSelection(e.key === 'ArrowUp' ? 'up' : 'down');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        snippetViewState.startCreate();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        const cur = snippetViewState.selectedSnippet;
        if (cur) snippetViewState.startEdit(cur);
      } else if (e.key === 'Enter') {
        const cur = snippetViewState.selectedSnippet;
        if (cur) {
          void snippetStore.paste(cur.expansion);
        } else if (filteredSnippets.length === 0) {
          snippetViewState.startCreate();
        }
      }
    });
    window.addEventListener('keydown', handleViewKeydown, true);

    await snippetStore.init();
    const status = await snippetStore.getStatus();
    permissionGranted = status.permissionGranted;
  });

  onDestroy(() => {
    unsubSearch?.();
    unsubKey?.();
    window.removeEventListener('keydown', handleViewKeydown, true);
    unregisterBrowseActions();
    snippetStore.dispose();
    snippetViewState.reset();
  });
</script>

{#if isFormMode}
  <SnippetFormView {context} {extensionId} />
{:else}
  <div class="view-container">
    {#if !permissionGranted}
      <div class="permission-banner" role="alert">
        <span class="permission-text">
          Accessibility permission is required for automatic text expansion in other apps.
        </span>
        <div class="permission-actions">
          <button
            type="button"
            class="banner-btn"
            onclick={() => snippetStore.openAccessibilityPreferences()}>Open Settings</button
          >
          <button type="button" class="banner-btn" onclick={recheckPermission}>Recheck</button>
        </div>
      </div>
    {/if}

    <div class="split-layout">
      <div
        class="list-pane custom-scrollbar"
        style:width="{leftWidth}px"
        role="listbox"
        aria-label="Snippets"
        bind:this={listEl}
      >
        {#if filteredSnippets.length === 0}
          <div class="list-empty">No snippets</div>
        {:else}
          {#each filteredSnippets as snippet, index (snippet.id)}
            {#if index === 0 && snippetViewState.pinnedCount > 0}
              <div class="list-section">Pinned</div>
            {/if}
            {#if index === snippetViewState.pinnedCount && snippetViewState.pinnedCount > 0}
              <div class="list-section">All Snippets</div>
            {/if}
            <button
              type="button"
              class="list-row"
              class:selected={selectedIndex === index}
              data-index={index}
              role="option"
              aria-selected={selectedIndex === index}
              onclick={() => snippetViewState.selectItem(index)}
            >
              <span class="row-icon">
                <asyar-icon name="snippets" size={16}></asyar-icon>
              </span>
              <span class="row-text">
                <span class="row-title">{snippet.name}</span>
                {#if snippet.keyword}
                  <span class="row-subtitle">{snippet.keyword}</span>
                {/if}
              </span>
              {#if snippet.isPrivate || snippet.pinned}
                <span class="row-trailing">
                  {#if snippet.isPrivate}
                    <span class="badge badge-warning">Private</span>
                  {/if}
                  {#if snippet.pinned}
                    <span class="pin-badge" aria-label="Pinned" data-testid="snippet-pin-icon">
                      <asyar-icon name="pin" size={13}></asyar-icon>
                    </span>
                  {/if}
                </span>
              {/if}
            </button>
          {/each}
        {/if}
      </div>

      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="resize-handle"
        class:active={isResizing}
        role="separator"
        aria-orientation="vertical"
        onmousedown={startResize}
      ></div>

      <div class="detail-pane">
        {#if selectedSnippet}
          <div class="snippet-detail-content custom-scrollbar">
            <div class="detail-header">
              <div class="detail-title-row">
                <h2 class="snippet-name">{selectedSnippet.name}</h2>
                {#if selectedSnippet.isPrivate}
                  <span class="badge badge-warning">Private</span>
                {/if}
              </div>
            </div>
            {#if selectedSnippet.keyword}
              <div class="keyword-row">
                <span class="badge badge-mono">{selectedSnippet.keyword}</span>
              </div>
            {/if}
            {#if selectedSnippet.redactedKinds?.length}
              <div class="secret-notice">
                <span class="badge badge-warning">Encrypted secret</span>
                <span class="secret-text">
                  {selectedSnippet.redactedKinds.join(', ')} — expands to the original value
                </span>
              </div>
            {:else}
              <pre class="snippet-expansion">{selectedSnippet.expansion}</pre>
            {/if}
          </div>

          <div class="metadata-panel">
            <div class="metadata-title">Information</div>
            <div class="metadata-grid">
              {#if selectedSnippet.keyword}
                <div class="meta-row">
                  <span class="meta-label">Keyword</span>
                  <span class="meta-value meta-mono">{selectedSnippet.keyword}</span>
                </div>
              {/if}
              {#if !selectedSnippet.redactedKinds?.length}
                <div class="meta-row">
                  <span class="meta-label">Length</span>
                  <span class="meta-value">{selectedSnippet.expansion.length} chars</span>
                </div>
              {/if}
              <div class="meta-row">
                <span class="meta-label">Visibility</span>
                <span class="meta-value">
                  {selectedSnippet.isPrivate ? 'Private (not synced)' : 'Synced'}
                </span>
              </div>
              <div class="meta-row">
                <span class="meta-label">Created</span>
                <span class="meta-value">{dateFormat.format(selectedSnippet.createdAt)}</span>
              </div>
            </div>
          </div>
        {:else}
          <div class="empty-state">
            <svg class="empty-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.5"
                d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.243-4.243 3 3 0 004.243 4.243z"
              />
            </svg>
            <p class="empty-title">
              {filteredSnippets.length === 0 ? 'No snippets yet' : 'Select a snippet'}
            </p>
            <p class="empty-description">
              {filteredSnippets.length === 0
                ? 'Create a snippet to expand keywords automatically in any app.'
                : 'Choose a snippet from the list to inspect its expansion.'}
            </p>
            {#if filteredSnippets.length === 0}
              <button type="button" class="btn-primary" onclick={() => snippetViewState.startCreate()}>
                Add First Snippet
              </button>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .view-container {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    min-height: 0;
  }

  .permission-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    margin: var(--space-4) var(--space-6) 0;
    padding: var(--space-3) var(--space-5);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--accent-warning, #f59e0b) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent-warning, #f59e0b) 35%, transparent);
  }

  .permission-text {
    font-size: var(--font-size-xs);
    color: var(--text-primary);
  }

  .permission-actions {
    display: flex;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .banner-btn {
    padding: var(--space-1) var(--space-3);
    border-radius: var(--radius-xs);
    border: 1px solid var(--border-color);
    background: var(--bg-secondary);
    color: var(--text-primary);
    font-size: var(--font-size-xs);
    cursor: pointer;
  }

  .split-layout {
    display: flex;
    flex: 1;
    min-height: 0;
    width: 100%;
  }

  .list-pane {
    flex-shrink: 0;
    overflow-y: auto;
    padding: var(--space-3) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .list-section {
    padding: var(--space-2) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: 600;
    color: var(--text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .list-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-sm);
    border: none;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
    font-family: inherit;
  }

  .list-row:hover {
    background: var(--bg-hover);
  }

  .list-row.selected {
    background: var(--bg-selected, var(--bg-hover));
  }

  .row-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .row-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .row-title {
    font-size: var(--font-size-sm);
    font-weight: 500;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row-subtitle {
    font-size: var(--font-size-xs);
    font-family: var(--font-mono);
    color: var(--text-tertiary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row-trailing {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .pin-badge {
    display: flex;
    align-items: center;
    color: var(--accent-primary);
    opacity: 0.75;
  }

  .list-empty {
    padding: var(--space-6);
    text-align: center;
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
  }

  .resize-handle {
    width: 4px;
    cursor: col-resize;
    background: transparent;
    border-left: 1px solid var(--border-color);
    flex-shrink: 0;
  }

  .resize-handle.active,
  .resize-handle:hover {
    border-left-color: var(--accent-primary);
  }

  .detail-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .snippet-detail-content {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .detail-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
  }

  .detail-title-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .snippet-name {
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .keyword-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--radius-xs);
    font-size: var(--font-size-xs);
    font-weight: 500;
    background: var(--bg-hover);
    color: var(--text-secondary);
  }

  .badge-mono {
    font-family: var(--font-mono);
  }

  .badge-warning {
    color: var(--accent-warning, #f59e0b);
    background: color-mix(in srgb, var(--accent-warning, #f59e0b) 15%, transparent);
  }

  .secret-notice {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-5);
    background: var(--bg-secondary);
    border-radius: var(--radius-sm);
  }

  .secret-text {
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
  }

  .snippet-expansion {
    font-family: var(--font-mono);
    font-size: var(--font-size-md);
    line-height: 1.6;
    color: var(--text-primary);
    white-space: pre-wrap;
    word-break: break-word;
    background: var(--bg-secondary);
    border-radius: var(--radius-sm);
    padding: var(--space-5);
    margin: 0;
  }

  .metadata-panel {
    border-top: 1px solid var(--border-color);
    padding: var(--space-4) var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    flex-shrink: 0;
  }

  .metadata-title {
    font-size: var(--font-size-xs);
    font-weight: 600;
    color: var(--text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .metadata-grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--font-size-xs);
  }

  .meta-label {
    color: var(--text-tertiary);
  }

  .meta-value {
    color: var(--text-primary);
    font-weight: 500;
  }

  .meta-mono {
    font-family: var(--font-mono);
  }

  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: var(--space-8);
    text-align: center;
    gap: var(--space-3);
  }

  .empty-icon {
    width: 56px;
    height: 56px;
    opacity: 0.3;
    color: var(--text-secondary);
  }

  .empty-title {
    margin: 0;
    font-size: var(--font-size-md);
    font-weight: 600;
    color: var(--text-primary);
  }

  .empty-description {
    margin: 0;
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
    max-width: 280px;
  }

  .btn-primary {
    margin-top: var(--space-2);
    padding: var(--space-3) var(--space-5);
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent-primary);
    color: #fff;
    font-size: var(--font-size-sm);
    font-weight: 500;
    cursor: pointer;
  }
</style>

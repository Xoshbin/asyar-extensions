<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ActionContext,
    environment,
    type IActionService,
    type IClipboardService,
    type IFeedbackService,
  } from 'asyar-sdk/contracts';
  import { onKey, onSearch, type ExtensionContext } from 'asyar-sdk/view';
  import { t } from '../i18n';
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
        title: t('ui.add_first'),
        label: t('ui.add_first'),
        icon: 'icon:plus',
        shortcut: 'Enter',
        primary: true,
        description: t('act.add_desc'),
        category: t('category'),
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => {
          snippetViewState.startCreate();
        },
      });
    }
    actions.registerAction({
      id: `${extensionId}:add`,
      title: t('act.add'),
      label: t('act.add'),
      icon: 'icon:plus',
      shortcut: 'Mod+N',
      description: t('act.add_desc'),
      category: t('category'),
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
      title: t('act.paste'),
      label: t('act.paste'),
      icon: 'icon:keyboard',
      shortcut: 'Enter',
      primary: true,
      description: t('act.paste_desc'),
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) await snippetStore.paste(cur.expansion);
      },
    });

    actions.registerAction({
      id: `${extensionId}:edit`,
      title: t('act.edit'),
      label: t('act.edit'),
      icon: 'icon:pencil',
      shortcut: 'Mod+E',
      description: t('act.edit_desc'),
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) snippetViewState.startEdit(cur);
      },
    });

    actions.registerAction({
      id: `${extensionId}:delete`,
      title: t('act.delete'),
      label: t('act.delete'),
      icon: 'icon:trash',
      shortcut: 'Control+X',
      description: t('act.delete_desc'),
      category: t('category'),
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
      title: t('act.copy'),
      label: t('act.copy'),
      icon: 'icon:copy',
      shortcut: 'Mod+Shift+C',
      description: t('act.copy_desc'),
      category: t('category'),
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
      title: t('act.duplicate'),
      label: t('act.duplicate'),
      icon: 'icon:layers',
      shortcut: 'Mod+D',
      description: t('act.duplicate_desc'),
      category: t('category'),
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
      title: s.pinned ? t('act.unpin_snippet') : t('act.pin_snippet'),
      label: s.pinned ? t('act.unpin_snippet') : t('act.pin_snippet'),
      icon: 'icon:pin',
      shortcut: 'Mod+.',
      description: t('act.pin_desc'),
      category: t('category'),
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
      description: t('act.private_desc'),
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = snippetViewState.selectedSnippet;
        if (cur) await snippetStore.togglePrivate(cur.id);
      },
    });

    actions.registerAction({
      id: `${extensionId}:clear-all`,
      title: t('act.clear_all'),
      label: t('act.clear_all'),
      icon: 'icon:trash',
      shortcut: 'Control+Shift+X',
      description: t('act.clear_all_desc'),
      category: t('category'),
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
    void environment.getEnvironment().catch(() => {});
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
  <div class="snippets-shell">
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
        role="listbox"
        aria-label={t('title')}
        bind:this={listEl}
      >
        {#if filteredSnippets.length === 0}
          <div class="empty-state">{t('no_snippets')}</div>
        {:else}
          {#each filteredSnippets as snippet, index (snippet.id)}
            {#if index === 0 && snippetViewState.pinnedCount > 0}
              <div class="group-header">Pinned</div>
            {/if}
            {#if index === snippetViewState.pinnedCount && snippetViewState.pinnedCount > 0}
              <div class="group-header">{t('ui.all')}</div>
            {/if}
            <button
              type="button"
              class="list-row"
              class:selected={selectedIndex === index}
              data-index={index}
              role="option"
              aria-selected={selectedIndex === index}
              onclick={() => snippetViewState.selectItem(index)}
              ondblclick={() => void snippetStore.paste(snippet.expansion)}
            >
              <span class="row-icon">
                <asyar-icon name="snippets" size="16"></asyar-icon>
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
                    <span class="badge badge-warning">{t('private_badge')}</span>
                  {/if}
                  {#if snippet.pinned}
                    <span class="pin-badge" title="Pinned" aria-label="Pinned" data-testid="snippet-pin-icon">
                      <asyar-icon name="icon:pin" size="13"></asyar-icon>
                    </span>
                  {/if}
                </span>
              {/if}
            </button>
          {/each}
        {/if}
      </div>

      <div class="detail-pane">
        {#if selectedSnippet}
          <div class="detail-body custom-scrollbar">
            {#if selectedSnippet.redactedKinds?.length}
              <div class="redacted-banner">
                Sensitive secret redacted ({selectedSnippet.redactedKinds.join(', ')}) — expands to the original value
              </div>
            {/if}
            <div class="detail-header">
              <h2 class="snippet-name">{selectedSnippet.name}</h2>
              {#if selectedSnippet.isPrivate}
                <span class="badge badge-warning">{t('private_badge')}</span>
              {/if}
            </div>
            {#if !selectedSnippet.redactedKinds?.length}
              {#if selectedSnippet.expansion}
                <pre class="text-preview">{selectedSnippet.expansion}</pre>
              {:else}
                <div class="empty-expansion">No expansion content</div>
              {/if}
            {/if}
          </div>

          <div class="info-panel">
            <div class="info-header">
              <span>Information</span>
            </div>
            <div class="info-rows">
              {#if selectedSnippet.keyword}
                <div class="info-row">
                  <span class="info-label">{t('ui.keyword')}</span>
                  <span class="info-value info-mono">{selectedSnippet.keyword}</span>
                </div>
              {/if}
              {#if !selectedSnippet.redactedKinds?.length}
                <div class="info-row">
                  <span class="info-label">{t('ui.length')}</span>
                  <span class="info-value">{selectedSnippet.expansion.length} chars</span>
                </div>
              {/if}
              <div class="info-row">
                <span class="info-label">{t('ui.visibility')}</span>
                <span class="info-value">
                  {selectedSnippet.isPrivate ? t('ui.visibility_private') : t('ui.visibility_synced')}
                </span>
              </div>
              <div class="info-row">
                <span class="info-label">{t('ui.created')}</span>
                <span class="info-value">{dateFormat.format(selectedSnippet.createdAt)}</span>
              </div>
            </div>
          </div>
        {:else}
          <div class="detail-empty-state">
            <p class="empty-title">
              {filteredSnippets.length === 0 ? t('no_snippets') : t('select_snippet')}
            </p>
            <p class="empty-description">
              {filteredSnippets.length === 0
                ? t('no_snippets_description')
                : t('select_snippet_description')}
            </p>
            {#if filteredSnippets.length === 0}
              <button type="button" class="btn-primary" onclick={() => snippetViewState.startCreate()}>
                {t('ui.add_first')}
              </button>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  :global(html, body) {
    margin: 0;
    padding: 0;
    overflow: hidden;
    overscroll-behavior: none;
  }

  .snippets-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100%;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-ui);
    overflow: hidden;
  }

  .permission-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    margin: var(--space-3) var(--space-4) 0;
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--accent-warning) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent-warning) 35%, transparent);
    flex-shrink: 0;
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
    cursor: default;
  }

  .split-layout {
    display: grid;
    grid-template-columns: 38% 1fr;
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow: hidden;
  }

  .list-pane {
    border-right: 1px solid var(--separator);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--space-2) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 2px;
    user-select: none;
  }

  .group-header {
    padding: var(--space-3) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium, 500);
    color: var(--text-tertiary);
  }

  .list-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: var(--shell-row-h, 38px);
    padding: var(--space-2) var(--space-3);
    border: none;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    cursor: default;
    font-family: var(--font-ui);
    font-size: var(--font-size-md);
    transition: background-color var(--transition-fast);
  }

  .list-row:hover {
    background: var(--bg-hover);
  }

  .list-row.selected {
    background: var(--bg-selected);
  }

  .row-icon {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
  }

  .row-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .row-title {
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: var(--font-weight-medium, 500);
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
    display: inline-flex;
    align-items: center;
    color: var(--accent-primary);
    flex-shrink: 0;
  }

  .empty-state {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
    padding: var(--space-4);
    text-align: center;
  }

  .detail-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }

  .detail-body {
    flex: 1;
    overflow: auto;
    overscroll-behavior: contain;
    padding: var(--space-6);
  }

  .detail-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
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

  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--radius-xs);
    font-size: var(--font-size-xs);
    font-weight: 500;
    background: var(--bg-hover);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .badge-warning {
    color: var(--accent-warning);
    background: color-mix(in srgb, var(--accent-warning) 14%, transparent);
  }

  .redacted-banner {
    margin-bottom: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    font-size: var(--font-size-xs);
    background: color-mix(in srgb, var(--accent-warning) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent-warning) 35%, transparent);
    color: var(--accent-warning);
  }

  .text-preview {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: var(--font-mono);
    font-size: var(--font-size-md);
    line-height: 1.6;
    color: var(--text-primary);
  }

  .empty-expansion {
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
    font-style: italic;
  }

  .info-panel {
    padding: var(--space-3) var(--space-6) var(--space-4);
    border-top: 1px solid var(--separator);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    flex-shrink: 0;
    user-select: none;
  }

  .info-header {
    display: flex;
    align-items: center;
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium, 500);
    color: var(--text-tertiary);
    padding-bottom: var(--space-1);
  }

  .info-rows {
    display: flex;
    flex-direction: column;
  }

  .info-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-1) 0;
    font-size: var(--font-size-sm);
    border-bottom: 1px solid var(--separator);
  }

  .info-row:last-child {
    border-bottom: none;
  }

  .info-label {
    color: var(--text-secondary);
  }

  .info-value {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-primary);
    font-weight: var(--font-weight-medium, 500);
  }

  .info-mono {
    font-family: var(--font-mono);
  }

  .detail-empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: var(--space-8);
    text-align: center;
    gap: var(--space-3);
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
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent-primary-fill);
    color: var(--text-on-accent);
    font-size: var(--font-size-sm);
    font-weight: 500;
    cursor: default;
  }
</style>

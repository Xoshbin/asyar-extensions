<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ActionContext,
    ClipboardItemType,
    type IActionService,
    type IClipboardHistoryService,
    type IFeedbackService,
    type IOpenerService,
    type ScriptScanIssueReason,
  } from 'asyar-sdk/contracts';
  import { onKey, onSearch, type ExtensionContext } from 'asyar-sdk/view';
  import { scriptStore } from '../scriptStore.svelte';
  import manifest from '../../manifest.json';

  interface Props {
    context: ExtensionContext;
    extensionId?: string;
  }

  let { context, extensionId = manifest.id }: Props = $props();

  const extId = untrack(() => extensionId);
  const actions = untrack(() => context.getService<IActionService>('actions'));
  const clipboard = untrack(() => context.getService<IClipboardHistoryService>('clipboard'));
  const opener = untrack(() => context.getService<IOpenerService>('opener'));
  const feedback = untrack(() => context.getService<IFeedbackService>('feedback'));

  let scripts = $derived(scriptStore.filteredScripts);
  let issues = $derived(scriptStore.filteredIssues);
  let selectedScript = $derived(scriptStore.selectedScript);
  let selectedIssue = $derived(scriptStore.selectedIssue);
  let selectedEntryId = $derived(scriptStore.selectedEntryId);
  let selectedPath = $derived(scriptStore.selectedPath);
  let hasAnyItems = $derived(scriptStore.scripts.length > 0 || scriptStore.issues.length > 0);

  let listEl = $state<HTMLDivElement | undefined>();
  let leftWidth = $state(260);
  let isResizing = $state(false);
  const MIN_LEFT_WIDTH = 200;
  const MAX_LEFT_WIDTH = 500;

  $effect(() => {
    const id = selectedEntryId;
    const container = listEl;
    if (!container || !id) return;
    const row = container.querySelector(`[data-entry-id="${CSS.escape(id)}"]`) as HTMLElement | null;
    row?.scrollIntoView({ block: 'nearest' });
  });

  function resolveIcon(icon: string | null): { kind: 'icon' | 'emoji'; value: string } {
    if (!icon) return { kind: 'icon', value: 'terminal' };
    if (icon.startsWith('icon:')) return { kind: 'icon', value: icon.slice(5) || 'terminal' };
    return { kind: 'emoji', value: icon };
  }

  function issueLabel(reason: ScriptScanIssueReason): string {
    switch (reason) {
      case 'directoryUnreadable':
        return 'Directory unavailable';
      case 'metadataUnreadable':
        return 'Metadata unavailable';
      case 'pathUnavailable':
        return 'Path unavailable';
      case 'notExecutable':
        return 'Not executable';
      case 'contentUnreadable':
        return 'Unreadable';
      case 'invalidHeader':
        return 'Invalid header';
    }
  }

  function toast(message: string): void {
    void feedback.report({
      kind: 'manual',
      severity: 'info',
      retryable: false,
      context: { message },
    });
  }

  async function triggerPrimaryAction(): Promise<void> {
    if (scriptStore.selectedScript) {
      await scriptStore.runSelected();
    } else if (scriptStore.selectedIssue?.fix === 'makeExecutable') {
      await scriptStore.makeSelectedExecutable();
    } else if (scripts.length === 0 && issues.length === 0) {
      await scriptStore.addDirectory();
    }
  }

  function startResize(e: MouseEvent): void {
    e.preventDefault();
    isResizing = true;
    const startX = e.clientX;
    const startWidth = leftWidth;

    function onMove(ev: MouseEvent): void {
      leftWidth = Math.max(
        MIN_LEFT_WIDTH,
        Math.min(MAX_LEFT_WIDTH, startWidth + (ev.clientX - startX)),
      );
    }

    function onUp(): void {
      isResizing = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  const SELECTED_ACTION_IDS = [
    `${extId}:run`,
    `${extId}:make-executable`,
    `${extId}:reveal`,
    `${extId}:copy-path`,
  ];

  const BROWSE_ACTION_IDS = [
    `${extId}:add-directory-empty`,
    `${extId}:add-directory`,
    `${extId}:rescan`,
    ...SELECTED_ACTION_IDS,
  ];

  function unregisterAllActions(): void {
    for (const id of BROWSE_ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  function syncActions(): void {
    unregisterAllActions();

    const script = scriptStore.selectedScript;
    const issue = scriptStore.selectedIssue;
    const path = scriptStore.selectedPath;
    const hasSelection = Boolean(script || issue);

    if (!hasSelection) {
      actions.registerAction({
        id: `${extId}:add-directory-empty`,
        title: 'Add Script Directory',
        label: 'Add Script Directory',
        icon: 'icon:plus',
        shortcut: 'Enter',
        primary: true,
        description: 'Choose a folder of scripts to watch',
        category: 'Scripts',
        extensionId: extId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          await scriptStore.addDirectory();
        },
      });
    }

    if (script) {
      actions.registerAction({
        id: `${extId}:run`,
        title: 'Run Script',
        label: 'Run Script',
        icon: 'icon:activity',
        shortcut: 'Enter',
        primary: true,
        description: 'Execute the selected script',
        category: 'Scripts',
        extensionId: extId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          await scriptStore.runSelected();
        },
      });
    } else if (issue?.fix === 'makeExecutable') {
      actions.registerAction({
        id: `${extId}:make-executable`,
        title: 'Make Executable',
        label: 'Make Executable',
        icon: 'icon:power',
        shortcut: 'Enter',
        primary: true,
        description: 'Mark this script as executable',
        category: 'Scripts',
        extensionId: extId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          await scriptStore.makeSelectedExecutable();
        },
      });
    }

    if (path) {
      actions.registerAction({
        id: `${extId}:reveal`,
        title: 'Reveal in Finder',
        label: 'Reveal in Finder',
        icon: 'icon:folder',
        shortcut: 'Mod+R',
        description: 'Show the script file in your file manager',
        category: 'Scripts',
        extensionId: extId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          const cur = scriptStore.selectedPath;
          if (cur) await opener.reveal(cur);
        },
      });

      actions.registerAction({
        id: `${extId}:copy-path`,
        title: 'Copy Path',
        label: 'Copy Path',
        icon: 'icon:clipboard',
        shortcut: 'Mod+Shift+C',
        description: 'Copy the script file path to clipboard',
        category: 'Scripts',
        extensionId: extId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          const cur = scriptStore.selectedPath;
          if (cur) {
            await clipboard.writeToClipboard({
              id: '',
              type: ClipboardItemType.Text,
              content: cur,
              sourceApp: '',
              timestamp: Date.now(),
              isFavorite: false,
            });
            toast('Copied path');
          }
        },
      });
    }

    actions.registerAction({
      id: `${extId}:add-directory`,
      title: 'Add Script Directory',
      label: 'Add Script Directory',
      icon: 'icon:plus',
      description: 'Add another folder of scripts to watch',
      category: 'Scripts',
      extensionId: extId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        await scriptStore.addDirectory();
      },
    });

    actions.registerAction({
      id: `${extId}:rescan`,
      title: 'Rescan Scripts',
      label: 'Rescan Scripts',
      icon: 'icon:refresh',
      description: 'Rescan all watched script directories',
      category: 'Scripts',
      extensionId: extId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        await scriptStore.rescan();
      },
    });
  }

  $effect(() => {
    void selectedScript?.dynamicId;
    void selectedIssue?.absolutePath;
    void selectedIssue?.fix;
    void selectedPath;
    untrack(() => {
      syncActions();
    });
  });

  function handleWindowKeydown(event: KeyboardEvent): void {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable]')) {
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      scriptStore.moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void triggerPrimaryAction();
    }
  }

  let unsubSearch: (() => void) | null = null;
  let unsubKey: (() => void) | null = null;

  onMount(async () => {
    await scriptStore.init();

    unsubSearch = onSearch((query) => {
      scriptStore.setSearch(query);
    });

    unsubKey = onKey((e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        scriptStore.moveSelection(e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'Enter') {
        void triggerPrimaryAction();
      }
    });

    window.addEventListener('keydown', handleWindowKeydown, true);
  });

  onDestroy(() => {
    unsubSearch?.();
    unsubKey?.();
    window.removeEventListener('keydown', handleWindowKeydown, true);
    unregisterAllActions();
    scriptStore.dispose();
  });
</script>

<div class="view-container">
  <div class="split-layout" class:resizing={isResizing}>
    <div
      class="list-pane custom-scrollbar"
      style:width="{leftWidth}px"
      bind:this={listEl}
      role="listbox"
      aria-label="Scripts"
    >
      {#if scripts.length === 0 && issues.length === 0}
        <div class="list-empty">
          {hasAnyItems ? 'No matching scripts' : 'No scripts'}
        </div>
      {:else}
        {#if scripts.length > 0}
          {#each scripts as script, index (script.dynamicId)}
            {@const iconInfo = resolveIcon(script.header.icon)}
            {#if index === 0 || scripts[index - 1]?.directoryPath !== script.directoryPath}
              <div class="section-header" title={script.directoryPath}>
                {script.directoryPath}
              </div>
            {/if}
            <button
              type="button"
              class="list-row"
              class:selected={selectedEntryId === `script:${script.dynamicId}`}
              data-entry-id={`script:${script.dynamicId}`}
              role="option"
              aria-selected={selectedEntryId === `script:${script.dynamicId}`}
              onclick={() => scriptStore.selectEntry(`script:${script.dynamicId}`)}
              ondblclick={() => void scriptStore.runSelected()}
            >
              <span class="row-leading">
                {#if iconInfo.kind === 'icon'}
                  <asyar-icon name={iconInfo.value} size={16}></asyar-icon>
                {:else}
                  <span class="row-emoji">{iconInfo.value}</span>
                {/if}
              </span>
              <span class="row-main">
                <span class="row-title">{script.displayName}</span>
                <span class="row-subtitle">{script.fileName}</span>
              </span>
              <span class="row-type">{script.header.mode}</span>
            </button>
          {/each}
        {/if}

        {#if issues.length > 0}
          <div class="section-header">Issues</div>
          {#each issues as issue, index (issue.absolutePath)}
            {#if index === 0 || issues[index - 1]?.directoryPath !== issue.directoryPath}
              <div class="section-header" title={issue.directoryPath}>
                {issue.directoryPath}
              </div>
            {/if}
            <button
              type="button"
              class="list-row"
              class:selected={selectedEntryId === `issue:${issue.absolutePath}`}
              data-entry-id={`issue:${issue.absolutePath}`}
              role="option"
              aria-selected={selectedEntryId === `issue:${issue.absolutePath}`}
              onclick={() => scriptStore.selectEntry(`issue:${issue.absolutePath}`)}
            >
              <span class="row-leading">
                <asyar-icon name="info" size={16}></asyar-icon>
              </span>
              <span class="row-main">
                <span class="row-title">{issue.fileName}</span>
                <span class="row-subtitle">{issue.message}</span>
              </span>
              <span class="row-type">Issue</span>
            </button>
          {/each}
        {/if}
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
      {#if selectedScript}
        {@const selectedIcon = resolveIcon(selectedScript.header.icon)}
        <div class="detail-content custom-scrollbar">
          <div class="detail-header">
            <div class="icon-box">
              {#if selectedIcon.kind === 'icon'}
                <asyar-icon name={selectedIcon.value} size={22}></asyar-icon>
              {:else}
                <span class="header-emoji">{selectedIcon.value}</span>
              {/if}
            </div>
            <div class="header-text">
              <div class="page-title">{selectedScript.displayName}</div>
              <div class="caption mono" title={selectedScript.absolutePath}>
                {selectedScript.absolutePath}
              </div>
            </div>
            <span class="badge badge-info">{selectedScript.header.mode}</span>
          </div>

          <div class="card">
            <div class="card-title">Configuration</div>
            <dl class="config-grid">
              <dt class="dt-label">File</dt>
              <dd class="dd-value mono">{selectedScript.fileName}</dd>
              <dt class="dt-label">Directory</dt>
              <dd class="dd-value mono">{selectedScript.directoryPath}</dd>
              <dt class="dt-label">Arguments</dt>
              <dd class="dd-value">
                {#if selectedScript.header.arguments.length === 0}
                  None
                {:else}
                  <div class="arg-list">
                    {#each selectedScript.header.arguments as argument (argument.name)}
                      <span class="badge badge-mono">{argument.name}</span>
                    {/each}
                  </div>
                {/if}
              </dd>
              {#if selectedScript.header.mode === 'inline'}
                <dt class="dt-label">Refresh</dt>
                <dd class="dd-value">
                  {selectedScript.header.refreshTimeSeconds
                    ? `${selectedScript.header.refreshTimeSeconds}s`
                    : 'Manual'}
                </dd>
              {/if}
            </dl>
          </div>
        </div>

        <section class="metadata-panel" aria-label="Information">
          <div class="metadata-title">Information</div>
          <div class="metadata-grid">
            <div class="meta-row">
              <span class="meta-label">Mode</span>
              <span class="meta-value">{selectedScript.header.mode}</span>
            </div>
            {#if selectedScript.header.mode === 'inline'}
              <div class="meta-row">
                <span class="meta-label">Refresh</span>
                <span class="meta-value">
                  {selectedScript.header.refreshTimeSeconds
                    ? `${selectedScript.header.refreshTimeSeconds}s`
                    : 'Manual'}
                </span>
              </div>
            {/if}
            <div class="meta-row">
              <span class="meta-label">Directory</span>
              <span class="meta-value mono" title={selectedScript.directoryPath}>
                {selectedScript.directoryPath}
              </span>
            </div>
            <div class="meta-row">
              <span class="meta-label">Arguments</span>
              <span class="meta-value">{selectedScript.header.arguments.length}</span>
            </div>
          </div>
        </section>
      {:else if selectedIssue}
        <div class="detail-content custom-scrollbar">
          <div class="detail-header">
            <div class="icon-box">
              <asyar-icon name="info" size={22}></asyar-icon>
            </div>
            <div class="header-text">
              <div class="page-title">{selectedIssue.fileName}</div>
              <div class="caption mono" title={selectedIssue.directoryPath}>
                {selectedIssue.directoryPath}
              </div>
            </div>
            <span class="badge badge-warning">{issueLabel(selectedIssue.reason)}</span>
          </div>

          <div class="warning-banner">
            <div class="warning-title">{issueLabel(selectedIssue.reason)}</div>
            <div class="warning-desc">{selectedIssue.message}</div>
          </div>

          <div class="card">
            <div class="card-title">File</div>
            <div class="dd-value mono">{selectedIssue.absolutePath}</div>
          </div>
        </div>
      {:else}
        <div class="empty-state">
          <asyar-icon name="terminal" size={44}></asyar-icon>
          <p class="empty-title">
            {hasAnyItems ? 'Select a script or issue' : 'No scripts found'}
          </p>
          <p class="empty-desc">
            {hasAnyItems
              ? 'Choose a script from the list to inspect or run it.'
              : 'Add a script directory to start running local scripts.'}
          </p>
          {#if !hasAnyItems}
            <button
              type="button"
              class="btn-primary"
              onclick={() => void scriptStore.addDirectory()}
            >
              Add Script Directory
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  :global(html, body, #app) {
    height: 100%;
    margin: 0;
    padding: 0;
    font-family: var(--font-ui);
    background: transparent;
    color: var(--text-primary);
  }
  .view-container {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    min-height: 0;
  }
  .split-layout {
    display: flex;
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow: hidden;
  }
  .split-layout.resizing {
    user-select: none;
  }
  .list-pane {
    flex-shrink: 0;
    overflow-y: auto;
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 2px;
    box-sizing: border-box;
  }
  .list-empty {
    padding: var(--space-6);
    text-align: center;
    color: var(--text-tertiary);
    font-size: var(--font-size-sm);
  }
  .section-header {
    padding: var(--space-3) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: 600;
    color: var(--text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .list-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-3) var(--space-4);
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font-size: var(--font-size-sm);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }
  .list-row:hover {
    background: var(--bg-hover);
  }
  .list-row.selected {
    background: var(--bg-selected, var(--bg-hover));
  }
  .row-leading {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--text-secondary);
  }
  .row-emoji {
    font-size: 14px;
    line-height: 1;
  }
  .row-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .row-title {
    font-size: var(--font-size-sm);
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-subtitle {
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-type {
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
    flex-shrink: 0;
  }
  .resize-handle {
    width: 4px;
    cursor: col-resize;
    flex-shrink: 0;
    background: transparent;
    border-left: 1px solid var(--border-color);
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
  .detail-content {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .detail-header {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }
  .icon-box {
    width: 40px;
    height: 40px;
    border-radius: var(--radius-md);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--text-secondary);
  }
  .header-emoji {
    font-size: 20px;
    line-height: 1;
  }
  .header-text {
    flex: 1;
    min-width: 0;
  }
  .page-title {
    font-size: var(--font-size-lg);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .caption {
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-top: 2px;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--radius-full);
    font-size: var(--font-size-xs);
    font-weight: 500;
    flex-shrink: 0;
  }
  .badge-info {
    background: color-mix(in srgb, var(--accent-primary) 16%, transparent);
    color: var(--accent-primary);
  }
  .badge-warning {
    background: color-mix(in srgb, var(--accent-warning) 16%, transparent);
    color: var(--accent-warning);
  }
  .badge-mono {
    font-family: var(--font-mono);
    border: 1px solid var(--border-color);
    color: var(--text-primary);
  }
  .card {
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    padding: var(--space-5);
    background: var(--bg-secondary);
  }
  .card-title {
    font-size: var(--font-size-xs);
    font-weight: 600;
    color: var(--text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: var(--space-4);
  }
  .config-grid {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--space-3) var(--space-6);
    margin: 0;
    font-size: var(--font-size-sm);
  }
  .dt-label {
    color: var(--text-tertiary);
    font-weight: 500;
  }
  .dd-value {
    margin: 0;
    color: var(--text-primary);
    word-break: break-all;
  }
  .arg-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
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
    gap: var(--space-4);
    font-size: var(--font-size-xs);
  }
  .meta-label {
    color: var(--text-tertiary);
    flex-shrink: 0;
  }
  .meta-value {
    color: var(--text-primary);
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: right;
  }
  .warning-banner {
    border: 1px solid color-mix(in srgb, var(--accent-warning) 35%, transparent);
    background: color-mix(in srgb, var(--accent-warning) 12%, transparent);
    border-radius: var(--radius-md);
    padding: var(--space-4);
  }
  .warning-title {
    font-size: var(--font-size-sm);
    font-weight: 600;
    color: var(--accent-warning);
  }
  .warning-desc {
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
    margin-top: var(--space-1);
  }
  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: var(--space-6);
    text-align: center;
    color: var(--text-tertiary);
  }
  .empty-title {
    margin: var(--space-2) 0 0;
    font-size: var(--font-size-md);
    font-weight: 600;
    color: var(--text-primary);
  }
  .empty-desc {
    margin: 0 0 var(--space-3);
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
    max-width: 320px;
  }
  .btn-primary {
    height: var(--size-lg);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    font-weight: 500;
    font-family: inherit;
    background: var(--accent-primary);
    color: var(--text-on-accent, #fff);
    border: none;
    cursor: pointer;
  }
</style>

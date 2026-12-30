<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ActionContext,
    environment,
    type IActionService,
    type IApplicationService,
    type IClipboardService,
    type IFeedbackService,
    type PortalRecord,
    type SearchBarAccessoryDropdownOption,
  } from 'asyar-sdk/contracts';
  import { onKey, onSearch, searchBarAccessory, type ExtensionContext } from 'asyar-sdk/view';
  import { t } from '../i18n';
  import { portalStore } from '../portalStore.svelte';
  import { ALL_TAGS_VALUE, portalViewState } from '../portalViewState.svelte';
  import { tokenizePortalLink } from '../portalPlaceholders';
  import PortalFormView from './PortalFormView.svelte';
  import manifest from '../../manifest.json';

  interface Props {
    context: ExtensionContext;
    extensionId?: string;
  }

  let { context, extensionId = manifest.id }: Props = $props();

  const actions = context.getService<IActionService>('actions');
  const applications = context.getService<IApplicationService>('application');
  const clipboard = context.getService<IClipboardService>('clipboard');
  const feedback = context.getService<IFeedbackService>('feedback');

  let filteredPortals = $derived(portalViewState.filteredPortals);
  let selectedIndex = $derived(portalViewState.selectedIndex);
  let selectedPortal = $derived(portalViewState.selectedPortal);
  let isFormMode = $derived(portalViewState.mode !== 'browse');

  let listEl: HTMLDivElement | undefined = $state();
  let leftWidth = $state(260);
  let isResizing = $state(false);
  const MIN_LEFT_WIDTH = 200;
  const MAX_LEFT_WIDTH = 500;

  let openWithModalOpen = $state(false);
  let openWithTarget = $state<PortalRecord | null>(null);
  let openWithChoice = $state('');
  let appOptions = $state<Array<{ value: string; label: string }>>([]);

  $effect(() => {
    const idx = selectedIndex;
    const container = listEl;
    if (!container || isFormMode) return;
    const row = container.querySelector(`[data-index="${idx}"]`) as HTMLElement | null;
    row?.scrollIntoView({ block: 'nearest' });
  });

  const dateTimeFormat = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });

  function formatOpenWithLabel(openWith?: string): string | undefined {
    if (!openWith) return undefined;
    const match = appOptions.find((a) => a.value === openWith);
    if (match) return match.label;
    return (
      openWith
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.app$/i, '') ?? openWith
    );
  }

  function toast(message: string): void {
    void feedback.report({
      kind: 'manual',
      severity: 'info',
      retryable: false,
      context: { message },
    });
  }

  const SELECTED_ACTION_IDS = [
    `${extensionId}:open`,
    `${extensionId}:open-with`,
    `${extensionId}:edit`,
    `${extensionId}:duplicate`,
    `${extensionId}:pin`,
    `${extensionId}:unpin`,
    `${extensionId}:copy-name`,
    `${extensionId}:copy-link`,
    `${extensionId}:toggle-hide`,
    `${extensionId}:delete`,
  ];

  const BROWSE_ACTION_IDS = [
    `${extensionId}:create-empty`,
    `${extensionId}:new-portal`,
    `${extensionId}:import`,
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
        description: t('act.new_desc'),
        category: t('category'),
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => portalViewState.startCreate(),
      });
    }
    actions.registerAction({
      id: `${extensionId}:new-portal`,
      title: t('act.new'),
      label: t('act.new'),
      icon: 'icon:plus',
      shortcut: 'Mod+N',
      description: t('act.new_desc'),
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => portalViewState.startCreate(),
    });
    actions.registerAction({
      id: `${extensionId}:import`,
      title: t('act.import'),
      label: t('act.import'),
      icon: 'icon:download',
      description: t('act.import_desc'),
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        await portalStore.importFromJsonDialog();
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

    const portal = portalViewState.selectedPortal;
    if (!portal) return;

    actions.registerAction({
      id: `${extensionId}:open`,
      title: t('act.open'),
      label: t('act.open'),
      icon: 'icon:globe',
      shortcut: 'Enter',
      primary: true,
      description: 'Open this portal',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (cur) await portalStore.open(cur.id);
      },
    });

    actions.registerAction({
      id: `${extensionId}:open-with`,
      title: t('act.open_with'),
      label: t('act.open_with'),
      icon: 'icon:terminal',
      description: 'Choose an application to open this portal',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        const cur = portalViewState.selectedPortal;
        if (!cur) return;
        openWithTarget = cur;
        openWithChoice = cur.openWith ?? appOptions[0]?.value ?? '';
        openWithModalOpen = true;
      },
    });

    actions.registerAction({
      id: `${extensionId}:edit`,
      title: t('action_edit'),
      label: t('action_edit'),
      icon: 'icon:pencil',
      shortcut: 'Mod+E',
      description: 'Edit this portal',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        const cur = portalViewState.selectedPortal;
        if (cur) portalViewState.startEdit(cur);
      },
    });

    actions.registerAction({
      id: `${extensionId}:duplicate`,
      title: t('action_duplicate'),
      label: t('action_duplicate'),
      icon: 'icon:copy',
      shortcut: 'Mod+D',
      description: 'Create a copy of this portal',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (!cur) return;
        const dup = await portalStore.create({
          name: `${cur.name} Copy`,
          url: cur.url,
          icon: cur.icon,
          openWith: cur.openWith,
          tags: cur.tags,
          pinned: cur.pinned,
          hiddenInRootSearch: cur.hiddenInRootSearch,
        });
        portalViewState.selectById(dup.id);
        toast('Portal duplicated');
      },
    });

    actions.registerAction({
      id: portal.pinned ? `${extensionId}:unpin` : `${extensionId}:pin`,
      title: portal.pinned ? t('act.unpin') : t('act.pin'),
      label: portal.pinned ? t('act.unpin') : t('act.pin'),
      icon: 'icon:pin',
      shortcut: 'Mod+Shift+P',
      description: 'Toggle pin status for this portal',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (cur) await portalStore.togglePin(cur.id);
      },
    });

    actions.registerAction({
      id: `${extensionId}:copy-name`,
      title: t('act.copy_name'),
      label: t('act.copy_name'),
      icon: 'icon:copy',
      shortcut: 'Mod+Shift+C',
      description: 'Copy portal name to clipboard',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (cur) {
          await clipboard.writeText(cur.name);
          toast('Copied name');
        }
      },
    });

    actions.registerAction({
      id: `${extensionId}:copy-link`,
      title: t('act.copy_link'),
      label: t('act.copy_link'),
      icon: 'icon:link',
      shortcut: 'Mod+Shift+L',
      description: 'Copy portal link to clipboard',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (cur) {
          await clipboard.writeText(cur.url);
          toast('Copied link');
        }
      },
    });

    actions.registerAction({
      id: `${extensionId}:toggle-hide`,
      title: portal.hiddenInRootSearch ? t('act.show_root') : t('act.hide_root'),
      label: portal.hiddenInRootSearch ? t('act.show_root') : t('act.hide_root'),
      icon: 'icon:eye',
      description: 'Toggle whether this portal appears in root search',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (cur) await portalStore.toggleHiddenInRootSearch(cur.id);
      },
    });

    actions.registerAction({
      id: `${extensionId}:delete`,
      title: t('action_delete'),
      label: t('action_delete'),
      icon: 'icon:trash',
      shortcut: 'Control+X',
      description: 'Delete this portal permanently',
      category: t('category'),
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      confirm: true,
      destructive: true,
      execute: async () => {
        const cur = portalViewState.selectedPortal;
        if (cur) {
          await portalStore.remove(cur.id);
          toast('Portal deleted');
        }
      },
    });
  }

  $effect(() => {
    const formActive = isFormMode;
    const selId = selectedPortal?.id ?? null;
    const selPinned = selectedPortal?.pinned ?? false;
    const selHidden = selectedPortal?.hiddenInRootSearch ?? false;
    void selPinned;
    void selHidden;

    untrack(() => {
      if (formActive) {
        unregisterBrowseActions();
      } else {
        registerBrowseBaseActions(Boolean(selId));
        registerSelectionActions();
      }
    });
  });

  // Sync tag filter accessory in header (⌘P)
  let lastTagListKey = '';
  $effect(() => {
    if (isFormMode) return;
    const tags = portalStore.getAllTags();
    const key = tags.join('\0');
    if (key === lastTagListKey) return;
    lastTagListKey = key;

    const options: SearchBarAccessoryDropdownOption[] = [
      { title: t('ui.all_tags'), value: ALL_TAGS_VALUE },
      ...tags.map((tag) => ({ title: tag, value: tag })),
    ];
    const currentTag = untrack(() => portalViewState.selectedTag);
    void searchBarAccessory.set({
      options,
      value: currentTag,
      buttonTitle: currentTag === ALL_TAGS_VALUE ? t('ui.all_tags') : currentTag,
    });
  });

  function handleViewKeydown(e: KeyboardEvent) {
    if (isFormMode || openWithModalOpen) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      portalViewState.moveSelection(e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      e.stopPropagation();
      portalViewState.startCreate();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
      const cur = portalViewState.selectedPortal;
      if (cur) {
        e.preventDefault();
        e.stopPropagation();
        portalViewState.startEdit(cur);
      }
    }
  }

  function startResize(e: MouseEvent) {
    e.preventDefault();
    isResizing = true;
    const startX = e.clientX;
    const startWidth = leftWidth;

    function onMove(ev: MouseEvent) {
      leftWidth = Math.max(MIN_LEFT_WIDTH, Math.min(MAX_LEFT_WIDTH, startWidth + (ev.clientX - startX)));
    }

    function onUp() {
      isResizing = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  async function confirmOpenWith() {
    const target = openWithTarget;
    const app = openWithChoice;
    openWithModalOpen = false;
    openWithTarget = null;
    if (target) {
      await portalStore.open(target.id, { openWith: app || undefined });
    }
  }

  let unsubSearch: (() => void) | null = null;
  let unsubKey: (() => void) | null = null;
  let unsubAccessory: (() => void) | null = null;

  onMount(async () => {
    void environment.getEnvironment().catch(() => {});
    await portalStore.init();

    try {
      const apps = await applications.listApplications();
      appOptions = [...apps]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((a) => ({ value: a.path, label: a.name }));
    } catch {
      appOptions = [];
    }

    unsubAccessory = searchBarAccessory.onChange((val) => {
      portalViewState.setTag(val);
    });

    unsubSearch = onSearch((query) => {
      portalViewState.setSearch(query);
    });

    unsubKey = onKey((e) => {
      if (isFormMode || openWithModalOpen) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        portalViewState.moveSelection(e.key === 'ArrowUp' ? 'up' : 'down');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        portalViewState.startCreate();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        const cur = portalViewState.selectedPortal;
        if (cur) portalViewState.startEdit(cur);
      } else if (e.key === 'Enter') {
        const cur = portalViewState.selectedPortal;
        if (cur) {
          void portalStore.open(cur.id);
        } else if (filteredPortals.length === 0) {
          portalViewState.startCreate();
        }
      }
    });
    window.addEventListener('keydown', handleViewKeydown, true);
  });

  onDestroy(() => {
    unsubSearch?.();
    unsubKey?.();
    unsubAccessory?.();
    window.removeEventListener('keydown', handleViewKeydown, true);
    void searchBarAccessory.clear();
    unregisterBrowseActions();
    portalStore.dispose();
  });
</script>

{#if isFormMode}
  <PortalFormView {context} {extensionId} />
{:else}
  <div class="view-container">
    <div class="split-layout" class:resizing={isResizing}>
      <div class="list-pane custom-scrollbar" style:width="{leftWidth}px" bind:this={listEl} role="listbox" aria-label={t('title')}>
        {#if filteredPortals.length === 0}
          <div class="list-empty">{t('no_portals')}</div>
        {:else}
          {#each filteredPortals as portal, index (portal.id)}
            <button
              type="button"
              data-index={index}
              class="list-row"
              class:selected={selectedIndex === index}
              role="option"
              aria-selected={selectedIndex === index}
              onclick={() => (portalViewState.selectedIndex = index)}
              ondblclick={() => void portalStore.open(portal.id)}
            >
              <span class="row-leading">
                {#if portal.icon.startsWith('icon:')}
                  <asyar-icon name={portal.icon.slice(5)} size={16}></asyar-icon>
                {:else if portal.icon.startsWith('data:') || portal.icon.startsWith('http')}
                  <img class="row-img" src={portal.icon} alt="" />
                {:else}
                  <span class="row-emoji">{portal.icon || '🔗'}</span>
                {/if}
              </span>
              <span class="row-title">{portal.name}</span>
              <span class="row-trailing">
                {#if portal.hiddenInRootSearch}
                  <span class="row-status-icon" title="Hidden in Root Search">
                    <asyar-icon name="eye" size={13}></asyar-icon>
                  </span>
                {/if}
                {#if portal.pinned}
                  <span class="row-status-icon" title="Pinned">
                    <asyar-icon name="pin" size={13}></asyar-icon>
                  </span>
                {/if}
              </span>
            </button>
          {/each}
        {/if}
      </div>

      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div class="resize-handle" class:active={isResizing} role="separator" aria-orientation="vertical" onmousedown={startResize}></div>

      <div class="detail-pane">
        {#if selectedPortal}
          {@const segments = tokenizePortalLink(selectedPortal.url)}
          {@const openWithLabel = formatOpenWithLabel(selectedPortal.openWith)}
          {@const openCount = selectedPortal.openCount ?? 0}
          <div class="portal-detail-content custom-scrollbar">
            <p class="portal-url-preview">
              {#each segments as seg}
                {#if seg.isArgument}
                  <span class="preview-arg-slot">_</span>
                {:else if seg.isPlaceholder}
                  <span class="preview-placeholder">{seg.text}</span>
                {:else}
                  {seg.text}
                {/if}
              {/each}
            </p>
          </div>

          <section class="metadata-panel" aria-label="Information">
            <div class="metadata-title">Information</div>
            <div class="metadata-grid">
              <div class="meta-row">
                <span class="meta-label">Name</span>
                <span class="meta-value">{selectedPortal.name}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">{t('ui.link')}</span>
                <span class="meta-value" title={selectedPortal.url}>{selectedPortal.url}</span>
              </div>
              {#if openWithLabel}
                <div class="meta-row">
                  <span class="meta-label">{t('ui.open_with')}</span>
                  <span class="meta-value">{openWithLabel}</span>
                </div>
              {/if}
              {#if selectedPortal.tags && selectedPortal.tags.length > 0}
                <div class="meta-row">
                  <span class="meta-label">{t('ui.tags')}</span>
                  <span class="meta-value">{selectedPortal.tags.join(', ')}</span>
                </div>
              {/if}
              <div class="meta-row">
                <span class="meta-label">{t('ui.created')}</span>
                <span class="meta-value">{dateTimeFormat.format(selectedPortal.createdAt)}</span>
              </div>
              {#if selectedPortal.updatedAt}
                <div class="meta-row">
                  <span class="meta-label">{t('ui.last_updated')}</span>
                  <span class="meta-value">{dateTimeFormat.format(selectedPortal.updatedAt)}</span>
                </div>
              {/if}
              <div class="meta-row">
                <span class="meta-label">{t('ui.opened')}</span>
                <span class="meta-value">{openCount} {openCount === 1 ? 'time' : 'times'}</span>
              </div>
            </div>
          </section>
        {:else}
          <div class="empty-state">
            <asyar-icon name="link" size={44}></asyar-icon>
            <p class="empty-title">
              {filteredPortals.length === 0 ? t('no_portals') : t('select_portal')}
            </p>
            <p class="empty-desc">
              {filteredPortals.length === 0
                ? t('no_portals_description')
                : t('select_portal_description')}
            </p>
            {#if filteredPortals.length === 0}
              <button type="button" class="btn-primary" onclick={() => portalViewState.startCreate()}>
                {t('ui.add_first')}
              </button>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if openWithModalOpen && openWithTarget}
  <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label={t('ui.open_with_title')}>
    <div class="modal-card">
      <h3 class="modal-title">{t('ui.open_with')}</h3>
      <select class="modal-select" bind:value={openWithChoice}>
        {#each appOptions as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick={() => (openWithModalOpen = false)}>
          Cancel
        </button>
        <button type="button" class="btn-primary" onclick={confirmOpenWith}>{t('ui.open_portal_btn')}</button>
      </div>
    </div>
  </div>
{/if}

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
    overscroll-behavior: contain;
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .list-empty {
    padding: var(--space-6);
    text-align: center;
    color: var(--text-tertiary);
    font-size: var(--font-size-sm);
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
  }
  .row-img {
    width: 16px;
    height: 16px;
    border-radius: 3px;
    object-fit: contain;
  }
  .row-emoji {
    font-size: 14px;
    line-height: 1;
  }
  .row-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }
  .row-trailing {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--text-tertiary);
    flex-shrink: 0;
  }
  .row-status-icon {
    display: inline-flex;
    align-items: center;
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
  .portal-detail-content {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .portal-url-preview {
    font-family: var(--font-ui);
    font-size: var(--font-size-md);
    line-height: 1.6;
    color: var(--text-primary);
    white-space: pre-wrap;
    word-break: break-all;
    margin: 0;
  }
  .preview-arg-slot {
    color: var(--accent-success);
    font-weight: 600;
  }
  .preview-placeholder {
    color: var(--accent-primary);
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
  .btn-primary,
  .btn-secondary {
    height: var(--size-lg);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    font-size: var(--font-size-sm);
    font-weight: 500;
    cursor: default;
  }
  .btn-primary {
    background: var(--accent-primary);
    color: var(--text-on-accent, #fff);
    border: none;
  }
  .btn-secondary {
    background: var(--bg-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-color);
  }
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal, 100);
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .modal-card {
    width: 340px;
    padding: var(--space-5);
    background: var(--bg-popup);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-popup);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .modal-title {
    margin: 0;
    font-size: var(--font-size-md);
    font-weight: 600;
  }
  .modal-select {
    height: var(--size-xl);
    padding: 0 var(--space-3);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    color: var(--text-primary);
    font-size: var(--font-size-sm);
  }
  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>

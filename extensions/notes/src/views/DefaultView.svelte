<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type IClipboardService,
    type IFeedbackService,
    type INotesService,
  } from 'asyar-sdk/contracts';
  import {
    handleMarkdownCopyClick,
    renderMarkdown,
    sanitizeHtml,
  } from 'asyar-sdk/preview';
  import { onKey, onSearch, type ExtensionContext } from 'asyar-sdk/view';
  import { noteStore, type Note } from '../noteStore.svelte';
  import { noteViewState } from '../noteViewState.svelte';
  import { extractTags } from '../noteLinks';
  import NoteFormView from './NoteFormView.svelte';
  import manifest from '../../manifest.json';

  interface Props {
    context: ExtensionContext;
    extensionId?: string;
  }

  let { context, extensionId = manifest.id }: Props = $props();

  const notesApi = context.getService<INotesService>('notes');
  const actions = context.getService<IActionService>('actions');
  const clipboard = context.getService<IClipboardService>('clipboard');
  const feedback = context.getService<IFeedbackService>('feedback');

  let filteredNotes = $derived(noteViewState.getFilteredNotes());
  let selectedIndex = $derived(noteViewState.selectedIndex);
  let selectedNote = $derived(noteViewState.selectedNote);
  let isFormMode = $derived(noteViewState.mode !== 'browse');

  let listEl: HTMLDivElement | undefined = $state();
  let leftWidth = $state(280);
  let isResizing = $state(false);
  const MIN_LEFT_WIDTH = 220;
  const MAX_LEFT_WIDTH = 520;

  // Scroll selected row into view when navigating via keyboard.
  $effect(() => {
    const idx = selectedIndex;
    const container = listEl;
    if (!container || isFormMode) return;
    const row = container.querySelector(`[data-index="${idx}"]`) as HTMLElement | null;
    row?.scrollIntoView({ block: 'nearest' });
  });

  let tags = $derived(selectedNote ? extractTags(selectedNote.body) : []);

  let renderedBodyHtml = $derived.by(() => {
    const body = selectedNote?.body ?? '';
    if (!body.trim()) return '';
    return sanitizeHtml(renderMarkdown(body));
  });

  let selectedId = $derived(selectedNote?.id ?? null);
  let backlinks = $state<Note[]>([]);
  $effect(() => {
    const id = selectedId;
    if (!id) {
      backlinks = [];
      return;
    }
    notesApi
      .backlinks(id)
      .then((rows) => {
        if (selectedId === id) backlinks = rows ?? [];
      })
      .catch(() => {
        if (selectedId === id) backlinks = [];
      });
  });

  function noteAsMarkdown(title: string, body: string): string {
    return title.trim() ? `# ${title}\n\n${body}` : body;
  }

  function toastSaved(message: string): void {
    void feedback.report({
      kind: 'manual',
      severity: 'success',
      retryable: false,
      context: { message },
    });
  }

  function jumpToNote(id: string) {
    void noteViewState.selectAfterMutation(id);
  }

  function previewOf(body: string): string {
    const firstLine = body.split('\n').find((l) => l.trim().length > 0);
    return firstLine?.trim() ?? '';
  }

  const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  function relativeTime(ms: number): string {
    const diffSeconds = Math.round((ms - Date.now()) / 1000);
    const abs = Math.abs(diffSeconds);
    if (abs < 60) return 'just now';
    if (abs < 3600) return relativeFormat.format(Math.round(diffSeconds / 60), 'minute');
    if (abs < 86400) return relativeFormat.format(Math.round(diffSeconds / 3600), 'hour');
    return relativeFormat.format(Math.round(diffSeconds / 86400), 'day');
  }

  let wordCount = $derived(
    selectedNote?.body.trim() ? selectedNote.body.trim().split(/\s+/).length : 0,
  );
  let charCount = $derived(selectedNote?.body.length ?? 0);

  const SELECTED_ACTION_IDS = [
    `${extensionId}:edit`,
    `${extensionId}:pin`,
    `${extensionId}:unpin`,
    `${extensionId}:duplicate`,
    `${extensionId}:copy-markdown`,
    `${extensionId}:stick-to-desktop`,
    `${extensionId}:export-markdown`,
    `${extensionId}:delete`,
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
        title: 'Create First Note',
        label: 'Create First Note',
        icon: 'icon:plus',
        shortcut: 'Enter',
        primary: true,
        description: 'Create your first note',
        category: 'Notes',
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => {
          noteViewState.startCreate();
        },
      });
    }
    actions.registerAction({
      id: `${extensionId}:add`,
      title: 'New Note',
      label: 'New Note',
      icon: 'icon:plus',
      shortcut: 'Mod+N',
      description: 'Create a new blank note',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        noteViewState.startCreate();
      },
    });
  }

  function registerBrowseSelectedActions() {
    actions.registerAction({
      id: `${extensionId}:edit`,
      title: 'Edit Note',
      label: 'Edit Note',
      icon: 'icon:pencil',
      shortcut: 'Enter',
      primary: true,
      description: 'Edit the selected note',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => {
        const n = noteViewState.selectedNote;
        if (n) noteViewState.startEdit(n);
      },
    });
    actions.registerAction({
      id: `${extensionId}:duplicate`,
      title: 'Duplicate Note',
      label: 'Duplicate Note',
      icon: 'icon:layers',
      shortcut: 'Mod+D',
      description: 'Create a copy of the selected note',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const n = noteViewState.selectedNote;
        if (!n) return;
        const now = Date.now();
        const dup: Note = {
          id: crypto.randomUUID(),
          title: n.title ? `${n.title} Copy` : '',
          body: n.body,
          createdAt: now,
          updatedAt: now,
          pinned: false,
        };
        noteStore.add(dup);
        await noteViewState.selectAfterMutation(dup.id);
      },
    });
    actions.registerAction({
      id: `${extensionId}:copy-markdown`,
      title: 'Copy as Markdown',
      label: 'Copy as Markdown',
      icon: 'icon:copy',
      shortcut: 'Mod+Shift+C',
      description: 'Copy the note content as Markdown',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const n = noteViewState.selectedNote;
        if (n) await clipboard.writeText(noteAsMarkdown(n.title, n.body));
      },
    });
    actions.registerAction({
      id: `${extensionId}:stick-to-desktop`,
      title: 'Stick to Desktop',
      label: 'Stick to Desktop',
      icon: 'icon:pin',
      description: 'Toggle a floating sticky note window on your desktop',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const n = noteViewState.selectedNote;
        if (!n) return;
        if (await notesApi.stickyIsStuck(n.id)) {
          await notesApi.stickyClose(n.id);
          toastSaved('Unstuck from desktop');
        } else {
          await notesApi.stickyOpen(n.id);
          toastSaved('Stuck to desktop');
        }
      },
    });
    actions.registerAction({
      id: `${extensionId}:export-markdown`,
      title: 'Export as Markdown',
      label: 'Export as Markdown',
      icon: 'icon:download',
      description: 'Save the selected note as a .md file',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: async () => {
        const n = noteViewState.selectedNote;
        if (!n) return;
        const path = await notesApi.exportMarkdown(n.id);
        if (path) toastSaved('Note exported');
      },
    });
    actions.registerAction({
      id: `${extensionId}:delete`,
      title: 'Delete Note',
      label: 'Delete Note',
      icon: 'icon:trash',
      shortcut: 'Control+X',
      description: 'Permanently delete the selected note',
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      confirm: true,
      destructive: true,
      execute: async () => {
        const n = noteViewState.selectedNote;
        if (n) noteStore.remove(n.id);
      },
    });
  }

  function unregisterBrowseActions() {
    for (const id of BROWSE_ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  // Synchronize browse actions with mode, selection, and pin state.
  let prevFormMode = $state<boolean | null>(null);
  let prevHasSelection = $state<boolean | null>(null);
  let prevPinState = $state<boolean | null>(null);

  $effect(() => {
    const form = isFormMode;
    const hasSelection = !form && Boolean(selectedNote);
    const pinned = !form && selectedNote ? Boolean(selectedNote.pinned) : null;

    if (form !== untrack(() => prevFormMode)) {
      prevFormMode = form;
      if (form) {
        unregisterBrowseActions();
        prevHasSelection = null;
        prevPinState = null;
        return;
      }
      registerBrowseBaseActions(hasSelection);
    }

    if (form) return;

    if (hasSelection !== untrack(() => prevHasSelection)) {
      prevHasSelection = hasSelection;
      registerBrowseBaseActions(hasSelection);
      if (hasSelection) {
        registerBrowseSelectedActions();
      } else {
        for (const id of SELECTED_ACTION_IDS) {
          actions.unregisterAction(id);
        }
      }
    }

    if (pinned !== untrack(() => prevPinState)) {
      prevPinState = pinned;
      actions.unregisterAction(`${extensionId}:pin`);
      actions.unregisterAction(`${extensionId}:unpin`);
      if (pinned === false) {
        actions.registerAction({
          id: `${extensionId}:pin`,
          title: 'Pin Note',
          label: 'Pin Note',
          icon: 'icon:pin',
          shortcut: 'Mod+.',
          description: 'Pin or unpin the selected note',
          category: 'Notes',
          extensionId,
          context: ActionContext.EXTENSION_VIEW,
          execute: async () => {
            const n = noteViewState.selectedNote;
            if (n) noteStore.togglePin(n.id);
          },
        });
      } else if (pinned === true) {
        actions.registerAction({
          id: `${extensionId}:unpin`,
          title: 'Unpin Note',
          label: 'Unpin Note',
          icon: 'icon:pin',
          shortcut: 'Mod+.',
          description: 'Pin or unpin the selected note',
          category: 'Notes',
          extensionId,
          context: ActionContext.EXTENSION_VIEW,
          execute: async () => {
            const n = noteViewState.selectedNote;
            if (n) noteStore.togglePin(n.id);
          },
        });
      }
    }
  });

  function handleWindowKeydown(e: KeyboardEvent) {
    if (isFormMode) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
      if (selectedNote) {
        e.preventDefault();
        e.stopPropagation();
        noteViewState.startEdit(selectedNote);
      }
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      noteViewState.moveSelection(e.key === 'ArrowUp' ? 'up' : 'down');
    }
  }

  function startResize(e: MouseEvent) {
    e.preventDefault();
    isResizing = true;
    const startX = e.clientX;
    const startWidth = leftWidth;
    const onMove = (ev: MouseEvent) => {
      leftWidth = Math.max(
        MIN_LEFT_WIDTH,
        Math.min(MAX_LEFT_WIDTH, startWidth + (ev.clientX - startX)),
      );
    };
    const onUp = () => {
      isResizing = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  let stopSearch: (() => void) | null = null;
  let stopKey: (() => void) | null = null;
  let stopNotesChanged: (() => void) | null = null;

  onMount(() => {
    void noteStore.reload();
    stopSearch = onSearch((query) => {
      if (!isFormMode) {
        void noteViewState.setSearch(query);
      }
    });
    stopKey = onKey(['ArrowUp', 'ArrowDown', 'e', 'E'], (ev) => {
      if (isFormMode) return;
      if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'e') {
        if (selectedNote) noteViewState.startEdit(selectedNote);
        return;
      }
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        noteViewState.moveSelection(ev.key === 'ArrowUp' ? 'up' : 'down');
      }
    });
    stopNotesChanged = notesApi.onChanged(() => {
      void noteStore.reload();
    });
    window.addEventListener('keydown', handleWindowKeydown, true);
  });

  onDestroy(() => {
    stopSearch?.();
    stopKey?.();
    stopNotesChanged?.();
    window.removeEventListener('keydown', handleWindowKeydown, true);
    unregisterBrowseActions();
    noteViewState.reset();
  });
</script>

{#if isFormMode}
  <NoteFormView {actions} {extensionId} />
{:else}
  <div class="split-layout" class:resizing={isResizing} aria-label="Notes">
    <div class="split-left custom-scrollbar" style="width: {leftWidth}px" bind:this={listEl}>
      {#if filteredNotes.length === 0}
        <div class="list-empty">
          {noteViewState.indexState === 'indexing' ? 'Still indexing your notes…' : 'No notes found'}
        </div>
      {:else}
        {#each filteredNotes as note, index (note.id)}
          {#if index === 0 && noteViewState.pinnedCount > 0}
            <div class="list-section">Pinned</div>
          {/if}
          {#if index === noteViewState.pinnedCount && noteViewState.pinnedCount > 0}
            <div class="list-section">All</div>
          {/if}
          <button
            type="button"
            class="list-row"
            class:selected={selectedIndex === index}
            data-index={index}
            onclick={() => noteViewState.selectItem(index)}
            ondblclick={() => noteViewState.startEdit(note)}
          >
            <span class="row-leading">
              <asyar-icon name="file-text" size="16"></asyar-icon>
            </span>
            <span class="row-content">
              <span class="row-title">{note.title || 'Untitled Note'}</span>
              {#if previewOf(note.body)}
                <span class="row-subtitle">{previewOf(note.body)}</span>
              {/if}
            </span>
            {#if note.pinned}
              <span class="pin-badge" aria-label="Pinned" data-testid="note-pin-icon">
                <asyar-icon name="pin" size="13"></asyar-icon>
              </span>
            {/if}
          </button>
        {/each}
      {/if}
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="split-divider"
      role="separator"
      aria-orientation="vertical"
      onmousedown={startResize}
    ></div>

    <div class="split-right">
      {#if selectedNote}
        <div class="note-preview custom-scrollbar">
          <div class="note-preview-header">
            <h1 class="note-preview-title">{selectedNote.title || 'Untitled Note'}</h1>
            <button
              type="button"
              class="btn-secondary btn-compact"
              onclick={() => selectedNote && noteViewState.startEdit(selectedNote)}
            >
              Edit
            </button>
          </div>

          {#if tags.length > 0}
            <div class="tag-row">
              {#each tags as tag (tag)}
                <span class="tag-badge">#{tag}</span>
              {/each}
            </div>
          {/if}

          {#if renderedBodyHtml}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="markdown-body note-markdown" onclick={handleMarkdownCopyClick}>
              {@html renderedBodyHtml}
            </div>
          {:else}
            <p class="note-empty-body">Empty note — press ↵ to start writing.</p>
          {/if}

          {#if backlinks.length > 0}
            <div class="backlinks-section">
              <div class="backlinks-header">Linked Mentions</div>
              {#each backlinks as n (n.id)}
                <button type="button" class="backlink-item" onclick={() => jumpToNote(n.id)}>
                  {n.title || 'Untitled Note'}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="metadata-list">
          <div class="metadata-header">Information</div>
          <div class="metadata-items">
            <div class="metadata-row">
              <span class="metadata-label">Words</span>
              <span class="metadata-value">{wordCount.toLocaleString()}</span>
            </div>
            <div class="metadata-row">
              <span class="metadata-label">Characters</span>
              <span class="metadata-value">{charCount.toLocaleString()}</span>
            </div>
            <div class="metadata-row">
              <span class="metadata-label">Modified</span>
              <span class="metadata-value" title={new Date(selectedNote.updatedAt).toLocaleString()}>
                {relativeTime(selectedNote.updatedAt)}
              </span>
            </div>
            {#if backlinks.length > 0}
              <div class="metadata-row">
                <span class="metadata-label">Mentions</span>
                <span class="metadata-value">{String(backlinks.length)}</span>
              </div>
            {/if}
          </div>
        </div>
      {:else}
        <div class="empty-state">
          <svg class="empty-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.5"
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
          <div class="empty-title">
            {filteredNotes.length === 0 ? 'No notes yet' : 'Select a note'}
          </div>
          <div class="empty-desc">
            {filteredNotes.length === 0
              ? 'Create your first note to get started'
              : 'Choose a note from the list to view or edit it'}
          </div>
          {#if filteredNotes.length === 0}
            <button
              type="button"
              class="btn-primary"
              onclick={() => noteViewState.startCreate()}
            >
              Create First Note
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  :global(html, body, #app) {
    height: 100%;
    margin: 0;
    padding: 0;
    overflow: hidden;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-ui);
  }

  .split-layout {
    display: flex;
    height: 100%;
    width: 100%;
    overflow: hidden;
  }

  .split-layout.resizing {
    user-select: none;
    cursor: col-resize;
  }

  .split-left {
    flex-shrink: 0;
    overflow-y: auto;
    padding: var(--space-2) 0;
  }

  .split-divider {
    width: 1px;
    background: var(--separator);
    cursor: col-resize;
    flex-shrink: 0;
    position: relative;
  }

  .split-divider::after {
    content: '';
    position: absolute;
    inset: 0 -3px;
  }

  .split-right {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .list-empty {
    padding: var(--space-8) var(--space-4);
    text-align: center;
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
  }

  .list-section {
    padding: var(--space-2) var(--space-4);
    font-size: var(--font-size-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-tertiary);
  }

  .list-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: calc(100% - var(--space-4));
    margin: 0 var(--space-2);
    padding: var(--space-2) var(--space-3);
    border: none;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    cursor: default;
    transition: background var(--transition-fast, 100ms ease);
  }

  .list-row:hover {
    background: var(--bg-hover);
  }

  .list-row.selected {
    background: var(--bg-selected, var(--bg-hover));
  }

  .row-leading {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .row-content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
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
    color: var(--text-tertiary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pin-badge {
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0.7;
    flex-shrink: 0;
    color: var(--accent-primary);
  }

  .note-preview {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-7) var(--space-8) var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .note-preview-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
  }

  .note-preview-title {
    margin: 0;
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
    line-height: 1.3;
  }

  .note-markdown {
    font-size: var(--font-size-md);
    line-height: 1.65;
    color: var(--text-primary);
  }

  .note-empty-body {
    margin: 0;
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
  }

  .tag-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .tag-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated, var(--bg-hover));
    border: 1px solid var(--border-color);
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
  }

  .backlinks-section {
    margin-top: var(--space-2);
    padding-top: var(--space-3);
    border-top: 1px solid var(--separator);
  }

  .backlinks-header {
    font-size: var(--font-size-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-tertiary);
    margin-bottom: var(--space-2);
  }

  .backlink-item {
    display: block;
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    padding: var(--space-2) 0;
    font-size: var(--font-size-sm);
    color: var(--accent-primary);
    cursor: default;
  }

  .backlink-item:hover {
    text-decoration: underline;
  }

  .metadata-list {
    flex-shrink: 0;
    border-top: 1px solid var(--separator);
    padding: var(--space-3) var(--space-8);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .metadata-header {
    font-size: var(--font-size-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-tertiary);
  }

  .metadata-items {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3) var(--space-6);
  }

  .metadata-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--font-size-xs);
  }

  .metadata-label {
    color: var(--text-tertiary);
  }

  .metadata-value {
    color: var(--text-secondary);
    font-weight: 500;
  }

  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: var(--space-8);
    text-align: center;
    gap: var(--space-2);
  }

  .empty-icon {
    width: 64px;
    height: 64px;
    opacity: 0.3;
    margin-bottom: var(--space-2);
  }

  .empty-title {
    font-size: var(--font-size-md);
    font-weight: 600;
    color: var(--text-primary);
  }

  .empty-desc {
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
    max-width: 280px;
  }

  .list-row:focus-visible,
  .backlink-item:focus-visible,
  .btn-primary:focus-visible,
  .btn-secondary:focus-visible {
    outline: none;
    box-shadow: var(--shadow-focus);
  }

  .btn-primary {
    margin-top: var(--space-4);
    padding: var(--space-2) var(--space-5);
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: var(--accent-primary-fill);
    color: var(--text-on-accent);
    font-family: var(--font-ui);
    font-size: var(--font-size-md);
    font-weight: 500;
    cursor: default;
    transition:
      background var(--transition-fast, 100ms ease),
      opacity var(--transition-fast, 100ms ease);
  }

  .btn-primary:hover {
    opacity: 0.92;
  }

  .btn-secondary {
    padding: var(--space-1) var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-ui);
    font-size: var(--font-size-xs);
    font-weight: 500;
    cursor: default;
    flex-shrink: 0;
  }

  .btn-secondary:hover {
    background: var(--bg-hover);
  }
</style>

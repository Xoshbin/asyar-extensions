<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { ActionContext, type IActionService } from 'asyar-sdk/contracts';
  import { noteStore, type Note } from '../noteStore.svelte';
  import { noteViewState } from '../noteViewState.svelte';
  import { extractTags, findWikilinkAtCursor } from '../noteLinks';
  import WikilinkPicker from './WikilinkPicker.svelte';

  interface Props {
    actions: IActionService;
    extensionId: string;
  }

  let { actions, extensionId }: Props = $props();

  const isEdit = $derived(
    noteViewState.mode === 'edit' && Boolean(noteViewState.editingNote),
  );

  let formTitle = $state('');
  let formBody = $state('');
  let formId = $state('');
  let titleEl: HTMLInputElement | undefined = $state();
  let bodyEl: HTMLTextAreaElement | undefined = $state();

  let wikilinkPickerOpen = $state(false);
  let wikilinkTriggerPos = $state(-1);
  let wikilinkQuery = $state('');

  $effect(() => {
    const editing = noteViewState.editingNote;
    if (noteViewState.mode === 'edit' && editing) {
      formId = editing.id;
      formTitle = editing.title;
      formBody = editing.body;
    } else {
      formId = crypto.randomUUID();
      formTitle = '';
      formBody = '';
    }
    wikilinkPickerOpen = false;
  });

  let tags = $derived(extractTags(formBody));

  let wikilinkCandidates = $derived(
    wikilinkPickerOpen
      ? noteStore.notes
          .filter(
            (n) =>
              n.id !== formId &&
              n.title.trim() &&
              n.title.toLowerCase().includes(wikilinkQuery.trim().toLowerCase()),
          )
          .slice(0, 8)
      : [],
  );

  async function handleSave() {
    if (isEdit && noteViewState.editingNote) {
      noteStore.update(formId, { title: formTitle, body: formBody });
      noteViewState.cancelForm();
      await noteViewState.selectAfterMutation(formId);
    } else {
      const now = Date.now();
      const note: Note = {
        id: formId,
        title: formTitle,
        body: formBody,
        createdAt: now,
        updatedAt: now,
        pinned: false,
      };
      noteStore.add(note);
      noteViewState.searchQuery = '';
      noteViewState.cancelForm();
      await noteViewState.selectAfterMutation(note.id);
    }
  }

  function handleCancel() {
    if (wikilinkPickerOpen) {
      wikilinkPickerOpen = false;
      bodyEl?.focus();
      return;
    }
    noteViewState.cancelForm();
  }

  function handleBodyInput(e: Event) {
    const input = e.target as HTMLTextAreaElement;
    const cursorPos = input.selectionStart ?? input.value.length;

    if (wikilinkPickerOpen) {
      if (cursorPos < wikilinkTriggerPos) {
        wikilinkPickerOpen = false;
        return;
      }
      const slice = input.value.slice(wikilinkTriggerPos, cursorPos);
      if (slice.includes(']') || slice.includes('\n')) {
        wikilinkPickerOpen = false;
      } else {
        wikilinkQuery = slice;
      }
      return;
    }

    const before = input.value.slice(Math.max(0, cursorPos - 2), cursorPos);
    if (before === '[[') {
      wikilinkTriggerPos = cursorPos;
      wikilinkQuery = '';
      wikilinkPickerOpen = true;
    }
  }

  function handleWikilinkInsert(title: string) {
    if (!bodyEl) return;
    const cursorPos = bodyEl.selectionStart ?? wikilinkTriggerPos;
    bodyEl.setRangeText(title + ']]', wikilinkTriggerPos, cursorPos, 'end');
    formBody = bodyEl.value;
    wikilinkPickerOpen = false;
    bodyEl.focus();
  }

  function handleFormKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleCancel();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      if (document.activeElement === bodyEl) {
        const cursorPos = bodyEl?.selectionStart ?? 0;
        const linkTitle = findWikilinkAtCursor(formBody, cursorPos);
        if (linkTitle) {
          const target = noteStore.notes.find(
            (n) =>
              n.id !== formId &&
              n.title.trim().toLowerCase() === linkTitle.trim().toLowerCase(),
          );
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            noteStore.update(formId, { title: formTitle, body: formBody });
            noteViewState.startEdit(target);
            return;
          }
        }
      }
      e.preventDefault();
      e.stopPropagation();
      void handleSave();
    }
  }

  const SAVE_ACTION_ID = `${extensionId}:save`;

  onMount(async () => {
    actions.registerAction({
      id: SAVE_ACTION_ID,
      title: isEdit ? 'Save Note' : 'Create Note',
      label: isEdit ? 'Save' : 'Create Note',
      icon: 'icon:check',
      shortcut: 'Mod+Enter',
      primary: true,
      category: 'Notes',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => handleSave(),
    });
    window.addEventListener('keydown', handleFormKeydown, true);
    await tick();
    requestAnimationFrame(() => titleEl?.focus());
  });

  onDestroy(() => {
    actions.unregisterAction(SAVE_ACTION_ID);
    window.removeEventListener('keydown', handleFormKeydown, true);
  });
</script>

<div class="form-view" data-no-focus-steal>
  <div class="form-view-body custom-scrollbar">
    <div class="form-view-header">
      <h2 class="form-title">{isEdit ? 'Edit Note' : 'New Note'}</h2>
    </div>

    <div class="field">
      <label class="field-label" for="note-form-title">Title</label>
      <input
        id="note-form-title"
        class="field-input"
        type="text"
        autocomplete="off"
        spellcheck="true"
        bind:this={titleEl}
        bind:value={formTitle}
        placeholder="Untitled Note"
      />
    </div>

    {#if tags.length > 0}
      <div class="tag-row">
        {#each tags as tag (tag)}
          <span class="tag-badge">#{tag}</span>
        {/each}
      </div>
    {/if}

    <div class="field field-grow">
      <label class="field-label" for="note-form-body">Body</label>
      <div class="body-wrapper">
        <textarea
          id="note-form-body"
          class="field-textarea custom-scrollbar"
          autocomplete="off"
          spellcheck="true"
          bind:this={bodyEl}
          bind:value={formBody}
          oninput={handleBodyInput}
          placeholder="Start writing… (type [[ to link a note, #tag to tag)"
        ></textarea>
        {#if wikilinkPickerOpen}
          <WikilinkPicker
            candidates={wikilinkCandidates}
            query={wikilinkQuery}
            onInsert={handleWikilinkInsert}
            onClose={() => (wikilinkPickerOpen = false)}
          />
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .form-view {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    height: 100%;
    overflow: hidden;
  }

  .form-view-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior-y: contain;
    padding: var(--space-5) var(--space-8);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .form-view-header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .form-title {
    margin: 0;
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .field-grow {
    flex: 1;
    min-height: 0;
  }

  .field-label {
    font-size: var(--font-size-xs);
    font-weight: 600;
    color: var(--text-secondary);
  }

  .field-input,
  .field-textarea {
    width: 100%;
    box-sizing: border-box;
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    background: var(--bg-tertiary);
    color: var(--text-primary);
    font-size: var(--font-size-md);
    line-height: 1.55;
    outline: none;
    transition:
      border-color var(--transition-fast, 100ms ease),
      box-shadow var(--transition-fast, 100ms ease);
  }

  .field-input {
    font-family: var(--font-ui);
    font-weight: 500;
  }

  .body-wrapper {
    flex: 1;
    min-height: 180px;
    display: flex;
    flex-direction: column;
    position: relative;
  }

  .field-textarea {
    flex: 1;
    resize: none;
    font-family: var(--font-mono, inherit);
    line-height: 1.65;
  }

  .field-input::placeholder,
  .field-textarea::placeholder {
    color: var(--text-tertiary);
  }

  .field-input:focus,
  .field-textarea:focus {
    border-color: var(--accent-primary);
    box-shadow: var(--shadow-focus);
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
</style>

<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type IExtensionManager,
  } from 'asyar-sdk/contracts';
  import type { ExtensionContext } from 'asyar-sdk/view';
  import { snippetStore } from '../snippetStore.svelte';
  import { snippetViewState } from '../snippetViewState.svelte';
  import PlaceholderPicker from './PlaceholderPicker.svelte';

  interface Props {
    context: ExtensionContext;
    extensionId: string;
    standalone?: boolean;
  }

  let { context, extensionId, standalone = false }: Props = $props();

  const actions = context.getService<IActionService>('actions');
  const extensions = context.getService<IExtensionManager>('extensions');

  const isEdit = $derived(
    !standalone &&
      snippetViewState.mode === 'edit' &&
      Boolean(snippetViewState.editingSnippet),
  );

  let formName = $state('');
  let formKeyword = $state('');
  let formExpansion = $state('');
  let formIsPrivate = $state(false);
  let formError = $state<string | null>(null);
  let formId = $state('');
  let saving = $state(false);

  let pickerOpen = $state(false);
  let triggerCursorPos = $state(-1);
  let nameEl: HTMLInputElement | undefined = $state();
  let formExpansionEl: HTMLTextAreaElement | undefined = $state();

  $effect(() => {
    const editing = snippetViewState.editingSnippet;
    if (!standalone && snippetViewState.mode === 'edit' && editing) {
      formId = editing.id;
      formName = editing.name;
      formKeyword = editing.keyword ?? '';
      formExpansion = editing.expansion;
      formIsPrivate = editing.isPrivate ?? false;
      formError = null;
    } else {
      formId = crypto.randomUUID();
      formName = '';
      formKeyword = '';
      formIsPrivate = false;
      formError = null;
      if (!standalone) {
        formExpansion = '';
      }
    }
    pickerOpen = false;
  });

  function handleExpansionInput(e: Event) {
    const input = e.target as HTMLTextAreaElement;
    const cursorPos = input.selectionStart ?? input.value.length;
    if (input.value[cursorPos - 1] === '{') {
      triggerCursorPos = cursorPos;
      pickerOpen = true;
    }
  }

  function openPickerViaButton() {
    triggerCursorPos = -1;
    pickerOpen = true;
    formExpansionEl?.focus();
  }

  function handleInsert(token: string) {
    if (!formExpansionEl) return;
    formExpansionEl.focus();
    if (triggerCursorPos > 0) {
      formExpansionEl.setRangeText('{' + token + '}', triggerCursorPos - 1, triggerCursorPos, 'end');
    } else {
      const start = formExpansionEl.selectionStart ?? formExpansionEl.value.length;
      const end = formExpansionEl.selectionEnd ?? formExpansionEl.value.length;
      formExpansionEl.setRangeText('{' + token + '}', start, end, 'end');
    }
    formExpansion = formExpansionEl.value;
  }

  async function handleSave() {
    if (saving) return;
    if (!formName.trim()) {
      formError = 'Name is required.';
      return;
    }
    if (!formExpansion.trim()) {
      formError = 'Expansion is required.';
      return;
    }
    if (formKeyword.trim() && /[A-Z]/.test(formKeyword)) {
      formError = 'Keyword must be lowercase.';
      return;
    }
    const normalizedKeyword = formKeyword.trim().toLowerCase();
    const isDuplicate =
      normalizedKeyword.length > 0 &&
      snippetStore
        .getAll()
        .some((s) => s.keyword === normalizedKeyword && s.id !== formId);
    if (isDuplicate) {
      formError = 'Keyword is already in use.';
      return;
    }

    saving = true;
    formError = null;
    try {
      if (isEdit && snippetViewState.editingSnippet) {
        await snippetStore.update(formId, {
          name: formName.trim(),
          keyword: normalizedKeyword,
          expansion: formExpansion,
          isPrivate: formIsPrivate,
        });
        snippetViewState.cancelEdit();
        await snippetViewState.selectAfterMutation(formId);
      } else {
        const created = await snippetStore.create({
          id: formId,
          name: formName.trim(),
          keyword: normalizedKeyword,
          expansion: formExpansion,
          isPrivate: formIsPrivate,
          createdAt: Date.now(),
        });
        if (standalone) {
          extensions.goBack();
          return;
        }
        snippetViewState.cancelEdit();
        await snippetViewState.selectAfterMutation(created.id);
      }
    } catch (err) {
      formError = err instanceof Error ? err.message : 'Failed to save snippet.';
    } finally {
      saving = false;
    }
  }

  function handleCancel() {
    if (pickerOpen) {
      pickerOpen = false;
      formExpansionEl?.focus();
      return;
    }
    snippetViewState.cancelEdit();
    if (standalone) {
      extensions.goBack();
    }
  }

  function handleFormKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleCancel();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      void handleSave();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      e.stopPropagation();
      openPickerViaButton();
    }
  }

  const SAVE_ACTION_ID = `${extensionId}:save`;
  const PLACEHOLDER_ACTION_ID = `${extensionId}:insert-placeholder`;

  onMount(async () => {
    if (standalone) {
      const prefill = await snippetStore.consumeCreatePrefill().catch(() => null);
      if (prefill !== null) {
        formExpansion = prefill;
      }
    }

    actions.registerAction({
      id: SAVE_ACTION_ID,
      title: isEdit ? 'Save Snippet' : 'Add Snippet',
      label: isEdit ? 'Save' : 'Add Snippet',
      icon: 'icon:check',
      shortcut: 'Mod+Enter',
      primary: true,
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => handleSave(),
    });
    actions.registerAction({
      id: PLACEHOLDER_ACTION_ID,
      title: 'Insert Placeholder',
      label: 'Insert Placeholder',
      icon: 'icon:code',
      shortcut: 'Mod+Shift+P',
      category: 'Snippets',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      execute: () => openPickerViaButton(),
    });
    window.addEventListener('keydown', handleFormKeydown, true);
    await tick();
    requestAnimationFrame(() => nameEl?.focus());
  });

  onDestroy(() => {
    actions.unregisterAction(SAVE_ACTION_ID);
    actions.unregisterAction(PLACEHOLDER_ACTION_ID);
    window.removeEventListener('keydown', handleFormKeydown, true);
  });
</script>

<div class="form-view" data-no-focus-steal>
  <div class="form-view-body custom-scrollbar">
    <div class="form-view-header">
      <h2 class="form-title">{isEdit ? 'Edit Snippet' : 'New Snippet'}</h2>
    </div>

    <div class="field">
      <label class="field-label" for="form-name">Name</label>
      <input
        id="form-name"
        class="field-input"
        type="text"
        autocomplete="off"
        bind:this={nameEl}
        bind:value={formName}
        placeholder="e.g. Support Email"
      />
    </div>

    <div class="field">
      <label class="field-label" for="form-keyword">Keyword (Optional)</label>
      <input
        id="form-keyword"
        class="field-input field-mono"
        type="text"
        autocomplete="off"
        bind:value={formKeyword}
        placeholder="e.g. ;email"
      />
      <p class="field-hint">Lowercase keyword that triggers expansion when typed in any app.</p>
    </div>

    <div class="field">
      <label class="field-label" for="form-expansion">Expansion</label>
      <div class="expansion-anchor">
        <div class="textarea-wrapper">
          <textarea
            id="form-expansion"
            class="field-textarea custom-scrollbar"
            autocomplete="off"
            rows="5"
            bind:this={formExpansionEl}
            bind:value={formExpansion}
            oninput={handleExpansionInput}
            placeholder="e.g. hello@example.com"
          ></textarea>
          <button
            type="button"
            class="picker-toggle"
            tabindex={-1}
            title="Insert Placeholder"
            onclick={openPickerViaButton}>{'{ }'}</button
          >
        </div>
        {#if pickerOpen}
          <PlaceholderPicker onInsert={handleInsert} onClose={() => (pickerOpen = false)} />
        {/if}
      </div>
      <p class="field-hint">
        Supported: {'{Selected Text}'}, {'{Clipboard}'}, {'{UUID}'}, {'{Date}'}, {'{Time}'},
        {'{Weekday}'}. Custom format supported e.g.
        <code class="code-inline">{'{Date format="YYYY-MM-DD"}'}</code>.<br />
        Type <code class="code-inline">{'{'}</code> to browse placeholders.
      </p>
    </div>

    <div class="private-toggle-row">
      <div class="toggle-info">
        <span class="toggle-label">Private snippet</span>
        <span class="toggle-hint">Exclude this snippet from cloud sync and backup exports.</span>
      </div>
      <label class="toggle-switch">
        <input id="form-is-private" type="checkbox" bind:checked={formIsPrivate} />
        <span class="toggle-slider"></span>
      </label>
    </div>

    {#if formError}
      <div class="form-error">{formError}</div>
    {/if}
  </div>
</div>

<style>
  .form-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    min-height: 0;
  }

  .form-view-body {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-6) var(--space-7);
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-height: 0;
  }

  .form-view-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .form-title {
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
    margin: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .field-label {
    font-size: var(--font-size-sm);
    font-weight: 500;
    color: var(--text-secondary);
  }

  .field-input,
  .field-textarea {
    width: 100%;
    box-sizing: border-box;
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    padding: var(--space-3) var(--space-4);
    color: var(--text-primary);
    font-size: var(--font-size-md);
    font-family: inherit;
    outline: none;
  }

  .field-input:focus,
  .field-textarea:focus {
    border-color: var(--accent-primary);
  }

  .field-mono,
  .field-textarea {
    font-family: var(--font-mono);
  }

  .field-textarea {
    flex: 1;
    resize: vertical;
    line-height: 1.5;
  }

  .expansion-anchor {
    position: relative;
  }

  .textarea-wrapper {
    display: flex;
    gap: var(--space-3);
    align-items: flex-start;
  }

  .picker-toggle {
    flex-shrink: 0;
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-color);
    background: var(--bg-secondary);
    color: var(--text-primary);
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    cursor: pointer;
  }

  .picker-toggle:hover {
    background: var(--bg-hover);
  }

  .field-hint {
    margin: 0;
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
    line-height: 1.5;
  }

  .code-inline {
    background: var(--bg-hover);
    padding: 1px 4px;
    border-radius: var(--radius-xs);
    font-family: var(--font-mono);
    font-size: 0.9em;
  }

  .private-toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-3) 0;
    border-top: 1px solid var(--separator, var(--border-color));
  }

  .toggle-info {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .toggle-label {
    font-size: var(--font-size-sm);
    font-weight: 500;
    color: var(--text-primary);
  }

  .toggle-hint {
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
  }

  .toggle-switch {
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 36px;
    height: 20px;
    cursor: pointer;
    flex-shrink: 0;
  }

  .toggle-switch input {
    opacity: 0;
    width: 0;
    height: 0;
  }

  .toggle-slider {
    position: absolute;
    inset: 0;
    background: var(--bg-hover);
    border: 1px solid var(--border-color);
    border-radius: 999px;
    transition: background 150ms ease;
  }

  .toggle-slider::before {
    content: '';
    position: absolute;
    height: 14px;
    width: 14px;
    left: 2px;
    top: 2px;
    background: var(--text-primary);
    border-radius: 50%;
    transition: transform 150ms ease;
  }

  .toggle-switch input:checked + .toggle-slider {
    background: var(--accent-primary);
    border-color: var(--accent-primary);
  }

  .toggle-switch input:checked + .toggle-slider::before {
    transform: translateX(16px);
    background: #fff;
  }

  .form-error {
    font-size: var(--font-size-sm);
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-sm);
    color: var(--accent-danger);
    background: color-mix(in srgb, var(--accent-danger) 10%, transparent);
  }
</style>

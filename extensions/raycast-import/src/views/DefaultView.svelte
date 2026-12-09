<script lang="ts">
  import { onMount } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type ILogService,
  } from 'asyar-sdk/contracts';
  import { onKey, type ExtensionContext } from 'asyar-sdk/view';
  import { raycastImportState as state } from '../raycastImportState.svelte';
  import manifest from '../../manifest.json';

  interface Props {
    context: ExtensionContext;
    extensionId?: string;
  }

  let { context, extensionId = manifest.id }: Props = $props();

  const actions = context.getService<IActionService>('actions');
  const log = context.getService<ILogService>('log');

  async function pickFile() {
    try {
      await state.pickAndChooseFile();
    } catch (e) {
      log.error(`Raycast import: file dialog error: ${e}`);
    }
  }

  function fileName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
  }

  const categories = $derived([
    {
      key: 'snippets' as const,
      label: 'Snippets',
      count: state.bundle?.snippets.length ?? 0,
      hint: 'Text expansions & keywords',
    },
    {
      key: 'portals' as const,
      label: 'Portals',
      count: state.bundle?.portals.length ?? 0,
      hint: 'Quicklinks & web searches',
    },
    {
      key: 'shortcuts' as const,
      label: 'Shortcuts',
      count: state.bundle?.shortcuts.length ?? 0,
      hint: 'Global hotkeys for apps and portals',
    },
    {
      key: 'aliases' as const,
      label: 'Aliases',
      count: state.bundle?.aliases.length ?? 0,
      hint: 'Short trigger keywords for apps and portals',
    },
  ]);

  const anyCategorySelected = $derived(
    state.selection.snippets ||
      state.selection.portals ||
      state.selection.shortcuts ||
      state.selection.aliases,
  );

  onMount(() => {
    state.reset();

    const unsubKey = onKey((e) => {
      if (e.key !== 'Escape') return;
      if (state.phase === 'password' || state.phase === 'preview') {
        e.preventDefault();
        state.reset();
      } else if (state.phase === 'error') {
        e.preventDefault();
        state.backToPreview();
      }
    });

    return () => {
      unsubKey();
      actions.unregisterAction(`${extensionId}:primary`);
      actions.unregisterAction(`${extensionId}:start-over`);
    };
  });

  $effect(() => {
    const phase = state.phase;
    const bundle = state.bundle;
    const summary = state.summary;

    const primaryId = `${extensionId}:primary`;
    const startOverId = `${extensionId}:start-over`;

    if (phase === 'importing') {
      actions.unregisterAction(primaryId);
      actions.unregisterAction(startOverId);
      return;
    }

    const primaryConfig =
      phase === 'pick'
        ? {
            title: 'Select Raycast Export…',
            label: 'Select Raycast Export…',
            icon: 'icon:folder',
            disabled: state.parsing,
            execute: () => pickFile(),
          }
        : phase === 'password'
          ? {
              title: 'Unlock',
              label: 'Unlock',
              icon: 'icon:unlock',
              disabled: !state.password || state.parsing,
              execute: () => state.submitPassword(),
            }
          : phase === 'preview' && bundle
            ? {
                title: 'Import',
                label: 'Import',
                icon: 'icon:download',
                disabled: !anyCategorySelected,
                execute: () => state.runImport(),
              }
            : phase === 'error'
              ? {
                  title: 'Back to Preview',
                  label: 'Back to Preview',
                  icon: 'icon:arrow-left',
                  disabled: false,
                  execute: async () => {
                    state.backToPreview();
                  },
                }
              : phase === 'done' && summary
                ? {
                    title: 'Import Another File',
                    label: 'Import Another File',
                    icon: 'icon:folder',
                    disabled: false,
                    execute: async () => {
                      state.reset();
                    },
                  }
                : null;

    if (primaryConfig) {
      const isModEnterPhase = phase === 'password' || phase === 'preview';
      actions.registerAction({
        id: primaryId,
        ...primaryConfig,
        shortcut: isModEnterPhase ? 'Mod+Enter' : 'Enter',
        primary: true,
        category: 'Raycast Import',
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
      });
    } else {
      actions.unregisterAction(primaryId);
    }

    if (phase === 'password' || (phase === 'preview' && bundle) || phase === 'error') {
      const isErrorPhase = phase === 'error';
      const label = isErrorPhase ? 'Start Over' : 'Back';
      actions.registerAction({
        id: startOverId,
        title: label,
        label,
        icon: isErrorPhase ? 'icon:refresh-cw' : 'icon:arrow-left',
        category: 'Raycast Import',
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          state.reset();
        },
      });
    } else {
      actions.unregisterAction(startOverId);
    }

    return () => {
      actions.unregisterAction(primaryId);
      actions.unregisterAction(startOverId);
    };
  });
</script>

<div class="raycast-import-view">
  <div class="import-body custom-scrollbar">
    {#if state.phase === 'pick'}
      <div class="empty-state">
        <div class="empty-icon">
          <asyar-icon name="icon:download" size="28"></asyar-icon>
        </div>
        <h2 class="empty-title">Import from Raycast</h2>
        <p class="empty-desc">
          Choose a Raycast export file (.rayconfig) or JSON export for snippets and quicklinks.
        </p>
        <button
          type="button"
          class="btn-primary"
          onclick={pickFile}
          disabled={state.parsing}
        >
          Select Raycast Export…
        </button>
        {#if state.parseError}
          <p class="text-caption password-error">{state.parseError}</p>
        {/if}
      </div>
    {:else if state.phase === 'password'}
      <form
        class="import-step"
        onsubmit={(e) => {
          e.preventDefault();
          void state.submitPassword();
        }}
      >
        <p class="text-title">Password-protected export</p>
        <p class="text-caption">
          Enter the password you set in Raycast when exporting
          {#if state.filePath}“{fileName(state.filePath)}”{/if}.
        </p>
        <input
          class="text-input"
          type="password"
          placeholder="Export password"
          bind:value={state.password}
        />
        {#if state.passwordError}
          <p class="text-caption password-error">Incorrect password. Try again.</p>
        {/if}
      </form>
    {:else if state.phase === 'preview' && state.bundle}
      <div class="import-step">
        <p class="text-title">
          Found in {state.filePath ? fileName(state.filePath) : 'export'}
        </p>
        <div class="card">
          {#each categories as category (category.key)}
            <label class="category-row">
              <div class="category-text">
                <span class="text-body">{category.label}</span>
                <span class="text-caption">{category.hint}</span>
              </div>
              <span class="category-count text-subtitle">{category.count}</span>
              <input
                type="checkbox"
                class="toggle-input"
                bind:checked={state.selection[category.key]}
                disabled={category.count === 0}
              />
            </label>
          {/each}
        </div>
        {#if state.bundle.skipped.hotkeys > 0 || state.bundle.skipped.aliases > 0}
          <p class="text-caption">
            Not importable:
            {#if state.bundle.skipped.hotkeys > 0}
              {state.bundle.skipped.hotkeys} hotkey{state.bundle.skipped.hotkeys === 1 ? '' : 's'}
              bound to Raycast commands or missing apps{/if}{#if state.bundle.skipped.hotkeys > 0 && state.bundle.skipped.aliases > 0},
            {/if}
            {#if state.bundle.skipped.aliases > 0}
              {state.bundle.skipped.aliases} alias{state.bundle.skipped.aliases === 1 ? '' : 'es'}
              bound to Raycast commands, missing apps, or with characters Asyar can't use{/if}.
          </p>
        {/if}
      </div>
    {:else if state.phase === 'importing'}
      <div class="loading-state">
        <div class="spinner" aria-hidden="true"></div>
        <p class="text-caption">Importing…</p>
      </div>
    {:else if state.phase === 'error'}
      <div class="import-step">
        <p class="text-title">Import failed</p>
        <p class="text-caption password-error">{state.errorMessage}</p>
      </div>
    {:else if state.phase === 'done' && state.summary}
      <div class="empty-state">
        <div class="empty-icon">
          <asyar-icon name="icon:download" size="28"></asyar-icon>
        </div>
        <h2 class="empty-title">Import complete</h2>
        <p class="empty-desc">Your Raycast items are ready in Asyar.</p>
        <div class="summary-rows">
          <span class="text-body"
            >Snippets: {state.summary.snippets.added} added, {state.summary.snippets.skipped} skipped</span
          >
          <span class="text-body"
            >Portals: {state.summary.portals.added} added, {state.summary.portals.skipped} skipped</span
          >
          <span class="text-body"
            >Shortcuts: {state.summary.shortcuts.added} added, {state.summary.shortcuts.skipped} skipped</span
          >
          <span class="text-body"
            >Aliases: {state.summary.aliases.added} added, {state.summary.aliases.skipped} skipped</span
          >
        </div>
        <button type="button" class="btn-primary" onclick={() => state.reset()}>
          Import Another File
        </button>
      </div>
    {/if}
  </div>
</div>

<style>
  .raycast-import-view {
    height: 100%;
    display: flex;
    flex-direction: column;
    color: var(--text-primary);
  }

  .import-body {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-6);
  }

  .import-step {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-width: 32rem;
    margin: 0 auto;
  }

  .empty-state,
  .loading-state {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: var(--space-3);
    max-width: 28rem;
    margin: 0 auto;
  }

  .empty-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 3rem;
    height: 3rem;
    border-radius: var(--radius-lg);
    background: var(--bg-secondary);
    color: var(--text-secondary);
  }

  .empty-title {
    margin: 0;
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .empty-desc {
    margin: 0;
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
    line-height: 1.5;
  }

  .text-title {
    margin: 0;
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .text-subtitle {
    font-size: var(--font-size-base);
    font-weight: 600;
    color: var(--text-primary);
  }

  .text-body {
    font-size: var(--font-size-sm);
    color: var(--text-primary);
  }

  .text-caption {
    margin: 0;
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
  }

  .card {
    background: var(--bg-secondary);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-lg);
    padding: 0 var(--space-4);
  }

  .category-row {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-3) 0;
    cursor: pointer;
  }

  .category-row + .category-row {
    border-top: 1px solid var(--separator);
  }

  .category-text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .category-count {
    min-width: var(--size-lg);
    text-align: right;
  }

  .text-input {
    width: 100%;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-secondary);
    color: var(--text-primary);
    font-size: var(--font-size-sm);
    outline: none;
    box-sizing: border-box;
  }

  .text-input:focus {
    border-color: var(--accent-primary);
  }

  .toggle-input {
    width: 1rem;
    height: 1rem;
    accent-color: var(--accent-primary);
    cursor: pointer;
  }

  .toggle-input:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .btn-primary {
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-md);
    border: none;
    background: var(--accent-primary);
    color: var(--text-on-accent, #fff);
    font-size: var(--font-size-sm);
    font-weight: 500;
    cursor: pointer;
  }

  .btn-primary:hover:not(:disabled) {
    filter: brightness(1.08);
  }

  .btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .password-error {
    color: var(--accent-danger);
  }

  .summary-rows {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
  }

  .spinner {
    width: 1.5rem;
    height: 1.5rem;
    border: 2px solid var(--border-subtle);
    border-top-color: var(--accent-primary);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>

<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type IApplicationService,
    type IBrowserService,
    type IClipboardService,
    type IFeedbackService,
    type IOpenerService,
  } from 'asyar-sdk/contracts';
  import type { ExtensionContext } from 'asyar-sdk/view';
  import { portalStore } from '../portalStore.svelte';
  import { portalViewState } from '../portalViewState.svelte';
  import { tokenizePortalLink } from '../portalPlaceholders';
  import { t } from '../i18n';
  import PlaceholderPicker from './PlaceholderPicker.svelte';

  interface Props {
    context: ExtensionContext;
    extensionId: string;
  }

  let { context, extensionId }: Props = $props();

  const actions = context.getService<IActionService>('actions');
  const applications = context.getService<IApplicationService>('application');
  const browser = context.getService<IBrowserService>('browser');
  const clipboard = context.getService<IClipboardService>('clipboard');
  const feedback = context.getService<IFeedbackService>('feedback');
  const opener = context.getService<IOpenerService>('opener');

  const isEdit = $derived(
    portalViewState.mode === 'edit' && Boolean(portalViewState.editingPortal),
  );
  const editingPortal = $derived(isEdit ? portalViewState.editingPortal : null);

  let name = $state('');
  let url = $state('');
  let icon = $state('icon:link');
  let openWith = $state('');
  let tagsText = $state('');
  let iconTouched = $state(false);
  let iconMenuOpen = $state(false);
  let saving = $state(false);
  let formError = $state<string | null>(null);

  let pickerOpen = $state(false);
  let triggerCursorPos = $state(-1);
  let urlTextareaEl: HTMLTextAreaElement | undefined = $state();
  let linkBackdropEl: HTMLDivElement | undefined = $state();
  let appOptions = $state<Array<{ value: string; label: string }>>([
    { value: '', label: t('ui.default_app') },
  ]);

  const QUICK_ICONS = [
    'icon:link',
    'icon:globe',
    'icon:search',
    'icon:folder',
    'icon:file-text',
    'icon:terminal',
    'icon:dev-tools',
    'icon:bookmark',
    'icon:star',
    'icon:pin',
  ];
  const QUICK_EMOJIS = ['🌐', '🔗', '🔍', '📖', '🐙', '📁', '⚡', '🛠️', '📝', '🎵'];

  let cancelled = false;
  let faviconTimer: ReturnType<typeof setTimeout> | null = null;
  let faviconRequestId = 0;

  onDestroy(() => {
    cancelled = true;
    if (faviconTimer) clearTimeout(faviconTimer);
    unregisterFormActions();
  });

  $effect(() => {
    const p = editingPortal;
    if (p) {
      name = p.name;
      url = p.url;
      icon = p.icon || 'icon:link';
      openWith = p.openWith ?? '';
      tagsText = (p.tags ?? []).join(', ');
      iconTouched = Boolean(p.icon);
    } else {
      name = '';
      url = '';
      icon = 'icon:link';
      openWith = '';
      tagsText = '';
      iconTouched = false;
    }
    formError = null;
    pickerOpen = false;
    iconMenuOpen = false;
  });

  const highlightedSegments = $derived(tokenizePortalLink(url));
  const submitDisabled = $derived(saving || !name.trim() || !url.trim());

  function scheduleFaviconFetch(candidateUrl: string) {
    if (iconTouched) return;
    if (faviconTimer) clearTimeout(faviconTimer);
    const trimmed = candidateUrl.trim();
    if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return;

    const reqId = ++faviconRequestId;
    faviconTimer = setTimeout(async () => {
      try {
        const favicon = await portalStore.fetchFavicon(trimmed);
        if (
          !cancelled &&
          reqId === faviconRequestId &&
          url.trim() === trimmed &&
          favicon &&
          !iconTouched
        ) {
          icon = favicon;
        }
      } catch {
        // Ignore favicon errors
      }
    }, 450);
  }

  onMount(async () => {
    try {
      const apps = await applications.listApplications();
      const sorted = [...apps].sort((a, b) => a.name.localeCompare(b.name));
      const opts: Array<{ value: string; label: string }> = [{ value: '', label: t('ui.default_app') }];
      for (const app of sorted) {
        opts.push({ value: app.path, label: app.name });
      }
      if (openWith && !opts.some((o) => o.value === openWith)) {
        const byName = sorted.find((a) => a.name.toLowerCase() === openWith.trim().toLowerCase());
        if (byName) {
          openWith = byName.path;
        } else {
          opts.push({ value: openWith, label: openWith });
        }
      }
      appOptions = opts;
    } catch {
      // Keep Default option when application index is unavailable
    }

    // Autofill on Create: active browser tab first, then clipboard URL/path
    if (!isEdit && !url.trim()) {
      try {
        const tab = await browser.getActiveTab().catch(() => null);
        if (!cancelled && !url.trim() && tab?.url && /^https?:\/\//i.test(tab.url)) {
          url = tab.url;
          if (!name && tab.title) {
            name = tab.title;
          }
          scheduleFaviconFetch(tab.url);
          return;
        }
      } catch {
        // Ignore browser bridge unavailability
      }

      if (cancelled || url.trim()) return;

      try {
        const clip = (await clipboard.readText().catch(() => ''))?.trim() ?? '';
        if (
          !cancelled &&
          !url.trim() &&
          clip &&
          (/^(https?:\/\/|[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)/i.test(clip) ||
            clip.startsWith('~/') ||
            clip.startsWith('/'))
        ) {
          url = clip;
          scheduleFaviconFetch(clip);
        }
      } catch {
        // Ignore clipboard errors
      }
    }

    urlTextareaEl?.focus();
  });

  const FORM_ACTION_IDS = [
    `${extensionId}:save`,
    `${extensionId}:insert-placeholder`,
    `${extensionId}:cancel`,
  ];

  function unregisterFormActions() {
    for (const id of FORM_ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  $effect(() => {
    const disabled = submitDisabled;
    const label = isEdit ? t('ui.update_portal') : t('ui.save_portal');

    untrack(() => {
      unregisterFormActions();
      actions.registerAction({
        id: `${extensionId}:save`,
        title: label,
        label,
        icon: 'icon:check',
        shortcut: 'Mod+Enter',
        primary: true,
        category: t('category'),
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: async () => {
          if (!disabled) {
            await handleSave();
          }
        },
      });
      actions.registerAction({
        id: `${extensionId}:insert-placeholder`,
        title: t('ui.insert_placeholder'),
        label: t('ui.insert_placeholder'),
        icon: 'icon:code',
        shortcut: 'Mod+Shift+P',
        category: t('category'),
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => openPickerViaButton(),
      });
      actions.registerAction({
        id: `${extensionId}:cancel`,
        title: 'Cancel',
        label: 'Cancel',
        icon: 'icon:x',
        shortcut: 'Escape',
        category: t('category'),
        extensionId,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => handleCancel(),
      });
    });
  });

  async function handleSave() {
    if (saving) return;
    if (!name.trim() || !url.trim()) {
      formError = 'Name and Link are required.';
      return;
    }

    const tags = tagsText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    saving = true;
    formError = null;
    try {
      if (isEdit && editingPortal) {
        await portalStore.update(editingPortal.id, {
          name: name.trim(),
          url: url.trim(),
          icon: icon.trim() || 'icon:link',
          openWith: openWith.trim() || undefined,
          tags: tags.length > 0 ? tags : undefined,
        });
        portalViewState.exitForm();
        portalViewState.selectById(editingPortal.id);
      } else {
        const created = await portalStore.create({
          name: name.trim(),
          url: url.trim(),
          icon: icon.trim() || 'icon:link',
          openWith: openWith.trim() || undefined,
          tags: tags.length > 0 ? tags : undefined,
        });
        portalViewState.exitForm();
        portalViewState.selectById(created.id);
      }
    } catch (err) {
      formError = err instanceof Error ? err.message : String(err);
      void feedback.report({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: `Failed to save portal: ${formError}` },
      });
    } finally {
      saving = false;
    }
  }

  function handleCancel() {
    if (pickerOpen) {
      closePicker();
      return;
    }
    if (iconMenuOpen) {
      iconMenuOpen = false;
      return;
    }
    cancelled = true;
    portalViewState.exitForm();
  }

  function handleFormKeydown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      void handleSave();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleCancel();
    }
  }

  function handleUrlInput(e: Event) {
    const input = e.target as HTMLTextAreaElement;
    const cursorPos = input.selectionStart ?? input.value.length;
    if (input.value[cursorPos - 1] === '{') {
      triggerCursorPos = cursorPos;
      pickerOpen = true;
    }
    scheduleFaviconFetch(input.value);
  }

  function openPickerViaButton() {
    triggerCursorPos = -1;
    pickerOpen = true;
    urlTextareaEl?.focus();
  }

  function handleInsert(token: string) {
    if (!urlTextareaEl) return;
    urlTextareaEl.focus();
    const insertion = token === 'query' ? '{argument}' : `{${token}}`;

    if (triggerCursorPos > 0) {
      urlTextareaEl.setRangeText(insertion, triggerCursorPos - 1, triggerCursorPos, 'end');
    } else {
      const start = urlTextareaEl.selectionStart ?? urlTextareaEl.value.length;
      const end = urlTextareaEl.selectionEnd ?? urlTextareaEl.value.length;
      urlTextareaEl.setRangeText(insertion, start, end, 'end');
    }

    url = urlTextareaEl.value;
  }

  function closePicker() {
    pickerOpen = false;
    triggerCursorPos = -1;
    urlTextareaEl?.focus();
  }

  async function handleBrowsePath() {
    try {
      const selected = await portalStore.pickPath('file');
      if (selected && selected.trim()) {
        url = selected;
        if (!name.trim()) {
          name = selected.split(/[\\/]/).pop() ?? selected;
        }
        if (!iconTouched) {
          icon = 'icon:file-text';
        }
      }
    } catch {
      // Ignore picker errors
    }
  }

  async function handleRefreshFavicon() {
    try {
      const favicon = await portalStore.fetchFavicon(url.trim());
      if (favicon) {
        icon = favicon;
        iconTouched = false;
      }
    } catch {
      // Ignore
    }
    iconMenuOpen = false;
  }
</script>

<svelte:window onkeydown={handleFormKeydown} />

<div class="form-shell">
  <div class="form-scroll">
    <div class="form-top-bar">
      <h2 class="form-title">{isEdit ? t('ui.update_portal') : t('ui.create_portal')}</h2>
      <button
        type="button"
        class="guide-link"
        onclick={() => void opener.open('https://docs.asyar.org')}
      >
        Guide
      </button>
    </div>

    {#if formError}
      <div class="form-error">{formError}</div>
    {/if}

    <div class="link-field-wrap">
      <label class="field-label" for="portal-url">{t('ui.link')}</label>
      <div class="link-box">
        <div bind:this={linkBackdropEl} class="link-highlight-backdrop" aria-hidden="true">
          {#each highlightedSegments as seg}
            <span class:token-highlight={seg.isPlaceholder}>{seg.text}</span>
          {/each}
          {#if url.endsWith('\n')}&nbsp;{/if}
        </div>
        <textarea
          id="portal-url"
          bind:this={urlTextareaEl}
          bind:value={url}
          class="link-textarea"
          rows={3}
          spellcheck={false}
          autocomplete="off"
          placeholder="https://www.google.com/search?q={'{argument}'}"
          oninput={handleUrlInput}
          onscroll={() => {
            if (linkBackdropEl && urlTextareaEl) {
              linkBackdropEl.scrollTop = urlTextareaEl.scrollTop;
            }
          }}></textarea>
        <div class="link-inline-actions">
          <button
            type="button"
            class="inline-icon-btn"
            tabindex={-1}
            title={t('ui.insert_placeholder')}
            onclick={openPickerViaButton}
          >
            <asyar-icon name="dev-tools" size={14}></asyar-icon>
          </button>
          <button
            type="button"
            class="inline-icon-btn"
            tabindex={-1}
            title={t('ui.choose_file_or_folder')}
            onclick={handleBrowsePath}
          >
            <asyar-icon name="folder" size={14}></asyar-icon>
          </button>
        </div>
      </div>

      {#if pickerOpen}
        <PlaceholderPicker onInsert={handleInsert} onClose={closePicker} />
      {/if}

      <p class="link-helper">
        Include
        <button type="button" class="inline-link" onclick={openPickerViaButton}>
          {'{'}argument{'}'}
        </button>
        or dynamic placeholders like {'{'}Clipboard{'}'}.
      </p>
    </div>

    <div class="field-group">
      <label class="field-label" for="portal-name">{t('ui.name_and_icon')}</label>
      <div class="name-icon-row">
        <input
          id="portal-name"
          class="name-input"
          type="text"
          bind:value={name}
          placeholder="Search Google"
        />
        <div class="icon-picker-wrap">
          <button
            type="button"
            class="icon-picker-btn"
            title={t('ui.choose_icon')}
            onclick={() => (iconMenuOpen = !iconMenuOpen)}
          >
            {#if icon.startsWith('icon:')}
              <asyar-icon name={icon.slice(5)} size={16}></asyar-icon>
            {:else if icon.startsWith('data:') || icon.startsWith('http')}
              <img class="icon-img" src={icon} alt="" />
            {:else}
              <span class="icon-emoji">{icon || '🔗'}</span>
            {/if}
            <svg class="picker-caret" viewBox="0 0 10 6" fill="none" aria-hidden="true">
              <path
                d="M1 1l4 4 4-4"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          {#if iconMenuOpen}
            <div class="icon-popover" role="dialog" aria-label="Portal Icon">
              <div class="icon-grid">
                {#each QUICK_ICONS as qIcon}
                  <button
                    type="button"
                    class="icon-choice"
                    class:selected={icon === qIcon}
                    onclick={() => {
                      icon = qIcon;
                      iconTouched = true;
                      iconMenuOpen = false;
                    }}
                  >
                    <asyar-icon name={qIcon.slice(5)} size={16}></asyar-icon>
                  </button>
                {/each}
                {#each QUICK_EMOJIS as emoji}
                  <button
                    type="button"
                    class="icon-choice"
                    class:selected={icon === emoji}
                    onclick={() => {
                      icon = emoji;
                      iconTouched = true;
                      iconMenuOpen = false;
                    }}
                  >
                    <span>{emoji}</span>
                  </button>
                {/each}
              </div>
              <div class="icon-custom-row">
                <input
                  class="icon-custom-input"
                  type="text"
                  bind:value={icon}
                  oninput={() => (iconTouched = true)}
                  placeholder="Emoji or icon:name"
                />
                {#if /^https?:\/\//i.test(url.trim())}
                  <button type="button" class="favicon-btn" onclick={handleRefreshFavicon}>
                    Favicon
                  </button>
                {/if}
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>

    <div class="field-group">
      <label class="field-label" for="portal-open-with">{t('ui.open_with')}</label>
      <select id="portal-open-with" class="field-select" bind:value={openWith}>
        {#each appOptions as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
    </div>

    <div class="field-group">
      <label class="field-label" for="portal-tags">{t('ui.tags')}</label>
      <input
        id="portal-tags"
        class="field-input"
        type="text"
        bind:value={tagsText}
        placeholder="work, dev, docs"
      />
    </div>
  </div>
</div>

<style>
  .form-shell {
    height: 100%;
    display: flex;
    flex-direction: column;
    background: transparent;
    color: var(--text-primary);
  }
  .form-scroll {
    flex: 1;
    overflow-y: auto;
    padding: var(--space-5) var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-width: 620px;
    width: 100%;
    margin: 0 auto;
    box-sizing: border-box;
  }
  .form-top-bar {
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
  .guide-link {
    background: none;
    border: none;
    padding: 0;
    color: var(--text-secondary);
    font-size: var(--font-size-xs);
    text-decoration: underline;
    cursor: default;
  }
  .guide-link:hover {
    color: var(--text-primary);
  }
  .form-error {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--accent-danger) 14%, transparent);
    color: var(--accent-danger);
    font-size: var(--font-size-xs);
  }
  .field-group,
  .link-field-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .field-label {
    font-size: var(--font-size-xs);
    font-weight: 500;
    color: var(--text-secondary);
  }
  .field-input,
  .field-select {
    height: var(--size-xl);
    padding: 0 var(--space-3);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    color: var(--text-primary);
    font-size: var(--font-size-md);
    font-family: var(--font-ui);
    outline: none;
  }
  .field-input:focus,
  .field-select:focus {
    border-color: var(--accent-primary);
    box-shadow: var(--shadow-focus);
  }
  .link-box {
    position: relative;
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    min-height: calc(var(--size-xl) * 2 + var(--space-5));
  }
  .link-box:focus-within {
    border-color: var(--accent-primary);
    box-shadow: var(--shadow-focus);
  }
  .link-highlight-backdrop,
  .link-textarea {
    font-family: var(--font-ui);
    font-size: var(--font-size-md);
    line-height: 1.5;
    padding: var(--space-3) var(--space-4) var(--space-8);
    margin: 0;
    width: 100%;
    box-sizing: border-box;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .link-highlight-backdrop {
    position: absolute;
    inset: 0;
    color: var(--text-primary);
    pointer-events: none;
    overflow: hidden;
  }
  .token-highlight {
    color: var(--accent-success);
  }
  .link-textarea {
    position: relative;
    background: transparent;
    color: transparent;
    caret-color: var(--text-primary);
    border: none;
    outline: none;
    resize: none;
    min-height: calc(var(--size-xl) * 2 + var(--space-5));
  }
  .link-textarea::placeholder {
    color: var(--text-tertiary);
  }
  .link-inline-actions {
    position: absolute;
    right: var(--space-2);
    bottom: var(--space-2);
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .inline-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--size-lg);
    height: var(--size-lg);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-color);
    background: var(--bg-secondary);
    color: var(--text-secondary);
    cursor: default;
  }
  .inline-icon-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }
  .link-helper {
    margin: 0;
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
    line-height: 1.4;
  }
  .inline-link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent-primary);
    font: inherit;
    cursor: default;
  }
  .inline-link:hover {
    text-decoration: underline;
  }
  .name-icon-row {
    display: flex;
    align-items: center;
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    height: var(--size-xl);
  }
  .name-icon-row:focus-within {
    border-color: var(--accent-primary);
    box-shadow: var(--shadow-focus);
  }
  .name-input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 var(--space-4);
    background: transparent;
    border: none;
    color: var(--text-primary);
    font-size: var(--font-size-md);
    outline: none;
  }
  .icon-picker-wrap {
    position: relative;
    flex-shrink: 0;
    height: 100%;
    border-left: 1px solid var(--border-color);
  }
  .icon-picker-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    height: 100%;
    padding: 0 var(--space-3);
    background: transparent;
    border: none;
    color: var(--text-secondary);
    cursor: default;
  }
  .icon-picker-btn:hover {
    color: var(--text-primary);
  }
  .icon-img {
    width: 16px;
    height: 16px;
    border-radius: 3px;
    object-fit: contain;
  }
  .icon-emoji {
    font-size: 14px;
    line-height: 1;
  }
  .picker-caret {
    width: 10px;
    height: 6px;
    flex-shrink: 0;
  }
  .icon-popover {
    position: absolute;
    right: 0;
    top: calc(100% + var(--space-1));
    z-index: var(--z-dropdown);
    width: 240px;
    padding: var(--space-3);
    background: var(--bg-popup);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-popup);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .icon-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: var(--space-1);
  }
  .icon-choice {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--size-lg);
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-primary);
    cursor: default;
  }
  .icon-choice:hover,
  .icon-choice.selected {
    background: var(--bg-hover);
    border-color: var(--border-color);
  }
  .icon-custom-row {
    display: flex;
    gap: var(--space-1);
    align-items: center;
  }
  .icon-custom-input {
    flex: 1;
    min-width: 0;
    height: var(--size-lg);
    padding: 0 var(--space-2);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    font-size: var(--font-size-xs);
  }
  .favicon-btn {
    height: var(--size-lg);
    padding: 0 var(--space-2);
    font-size: var(--font-size-xs);
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    cursor: default;
  }
  .favicon-btn:hover {
    background: var(--bg-hover);
  }
</style>

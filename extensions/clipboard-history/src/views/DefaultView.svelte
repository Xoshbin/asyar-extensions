<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    ActionContext,
    ClipboardItemType,
    type ClipboardHistoryItem,
    type IActionService,
    type IAiService,
    type IEnvironmentService,
    type ISnippetsService,
  } from 'asyar-sdk/contracts';
  import {
    onKey,
    onSearch,
    searchBarAccessory,
    type ExtensionContext,
    type ViewKeyEvent,
  } from 'asyar-sdk/view';
  import {
    clipboardViewState,
    fetchFullItemForId,
    getItemTitle,
    onScrolledToEnd,
    onSearchChanged,
    onViewActivated,
  } from '../state.svelte';
  import { getItemDisplay } from '../snippetHighlight';
  import manifest from '../../manifest.json';
  import { fetchUrlContent, type FetchResult } from '../urlFetcher';
  import {
    FILE_THUMB_DIM,
    IMAGE_EXT_RE,
    fileNameOf,
    loadFileThumbnails,
    parseFilePaths,
  } from '../filePreview';

  interface Props {
    context: ExtensionContext;
    extensionId: string;
  }

  let { context, extensionId }: Props = $props();

  const actions = context.getService<IActionService>('actions');
  const snippets = context.getService<ISnippetsService>('snippets');
  const ai = context.getService<IAiService>('ai');
  const environment = context.getService<IEnvironmentService>('environment');

  let platform = $state<'macos' | 'windows' | 'linux'>('macos');
  let listEl = $state<HTMLDivElement | null>(null);

  let fileThumbnails = $state<Record<string, string | null>>({});
  let currentFilesContent = '';

  let urlPreviewState = $state<{ url: string; result: FetchResult | 'loading' } | null>(null);
  let urlBlobUrl = $state('');

  let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let fullItemTimer: ReturnType<typeof setTimeout> | undefined;
  let fileThumbTimer: ReturnType<typeof setTimeout> | undefined;

  const selected = $derived(clipboardViewState.selectedItem);
  const fullItem = $derived(clipboardViewState.selectedFullItem);
  const effectiveContent = $derived(
    (fullItem?.id === selected?.id ? fullItem?.content : undefined) ?? selected?.content ?? '',
  );
  const imageSrc = $derived(
    (fullItem?.id === selected?.id ? fullItem?.imageDataUrl : undefined) ??
      (effectiveContent.startsWith('data:') ? effectiveContent : ''),
  );
  const isUrl = $derived(
    selected?.type === ClipboardItemType.Text && /^https?:\/\/[^\s]+$/.test(effectiveContent.trim()),
  );

  function formatDate(ts: number): string {
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return String(ts);
    }
  }

  function typeIcon(type: string): string {
    switch (type) {
      case ClipboardItemType.Image:
        return 'image';
      case ClipboardItemType.Files:
        return 'folder';
      case ClipboardItemType.Html:
      case ClipboardItemType.Rtf:
        return 'code';
      default:
        return 'clipboard';
    }
  }

  function isImageOrSingleFile(item: ClipboardHistoryItem | null): boolean {
    if (!item) return false;
    if (item.type === ClipboardItemType.Image) return true;
    if (item.type === ClipboardItemType.Files) {
      if (item.content) return parseFilePaths(item.content).length === 1;
      return item.preview?.startsWith('1 file') ?? false;
    }
    return false;
  }

  function isImageItem(item: ClipboardHistoryItem | null): boolean {
    if (!item) return false;
    if (item.type === ClipboardItemType.Image) return true;
    if (item.type === ClipboardItemType.Files) {
      const content = (fullItem?.id === item.id ? fullItem.content : undefined) ?? item.content;
      if (content) {
        const paths = parseFilePaths(content);
        return paths.length === 1 && IMAGE_EXT_RE.test(paths[0]);
      }
      return Boolean(item.preview?.startsWith('1 file') && IMAGE_EXT_RE.test(item.preview));
    }
    return false;
  }

  async function assertTextSendable(actionTitle: string): Promise<string | null> {
    const item = clipboardViewState.selectedItem;
    if (!item) return null;

    if (item.type === ClipboardItemType.Files) {
      await clipboardViewState.feedbackService?.report({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: `${actionTitle} is not supported for file items yet.` },
      });
      return null;
    }

    if (item.type === ClipboardItemType.Image) {
      const path = item.content ?? (await fetchFullItemForId(item.id))?.content;
      if (!path || !clipboardViewState.screenService) return null;
      try {
        const extracted = await clipboardViewState.screenService.recognizeImageFile(path);
        if (!extracted || !extracted.trim()) {
          await clipboardViewState.feedbackService?.showHUD('No text found in image');
          return null;
        }
        return extracted.trim();
      } catch {
        return null;
      }
    }

    const text = await clipboardViewState.getPlainText(item);
    return text.trim() ? text : null;
  }

  async function beginRenamePrompt() {
    const item = clipboardViewState.selectedItem;
    if (!item) return;
    clipboardViewState.startRename(item);
    try {
      const result = await actions.openPrompt({
        title: 'Rename Entry...',
        value: item.customTitle ?? (item.preview ? getItemTitle(item) : ''),
        placeholder: 'Custom title (leave empty to clear)',
        contextLabel: 'Clipboard History',
        icon: 'clipboard',
      });
      if (result !== null) {
        await clipboardViewState.saveRename(result);
      } else {
        clipboardViewState.cancelRename();
      }
    } catch {
      clipboardViewState.cancelRename();
    }
  }

  const ACTION_IDS = [
    `${manifest.id}:paste`,
    `${manifest.id}:copy`,
    `${manifest.id}:paste-plain`,
    `${manifest.id}:pin`,
    `${manifest.id}:unpin`,
    `${manifest.id}:rename`,
    `${manifest.id}:toggle-html`,
    `${manifest.id}:open-browser`,
    `${manifest.id}:open-preview`,
    `${manifest.id}:reveal`,
    `${manifest.id}:ocr`,
    `${manifest.id}:save-snippet`,
    `${manifest.id}:ask-ai`,
    `${manifest.id}:clear-multi`,
    `${manifest.id}:delete`,
    `${manifest.id}:clear-history`,
  ];

  function registerActions() {
    const register = (
      id: string,
      opts: Omit<
        Parameters<IActionService['registerAction']>[0],
        'id' | 'extensionId' | 'context' | 'execute'
      > & {
        handler: () => Promise<void> | void;
      },
    ) => {
      const { handler, ...rest } = opts;
      actions.registerAction({
        id,
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        ...rest,
        execute: handler,
      });
    };

    register(`${extensionId}:paste`, {
      title: 'Paste',
      label: 'Paste',
      icon: 'icon:clipboard',
      shortcut: 'Enter',
      primary: true,
      handler: async () => {
        if (clipboardViewState.selectedIds.length > 1) {
          await clipboardViewState.pasteMergedSelection();
        } else if (clipboardViewState.selectedItem) {
          await clipboardViewState.handleItemAction(clipboardViewState.selectedItem, 'paste');
        }
      },
    });

    register(`${extensionId}:copy`, {
      title: 'Copy to Clipboard',
      label: 'Copy',
      icon: 'icon:copy',
      shortcut: 'Mod+Enter',
      handler: async () => {
        if (clipboardViewState.selectedItem) {
          await clipboardViewState.copyItem(clipboardViewState.selectedItem);
        }
      },
    });

    register(`${extensionId}:paste-plain`, {
      title: 'Paste as Plain Text',
      label: 'Paste as Plain Text',
      icon: 'icon:type',
      shortcut: platform === 'macos' ? 'Control+Mod+Enter' : 'Mod+Shift+Enter',
      handler: async () => {
        await clipboardViewState.pasteAsPlainText();
      },
    });

    register(`${extensionId}:pin`, {
      title: 'Pin Item',
      icon: 'icon:pin',
      shortcut: 'Mod+.',
      handler: async () => {
        if (clipboardViewState.selectedItem) {
          await clipboardViewState.toggleFavorite(clipboardViewState.selectedItem.id);
        }
      },
    });

    register(`${extensionId}:rename`, {
      title: 'Rename',
      label: 'Rename',
      icon: 'icon:pencil',
      shortcut: 'Mod+Shift+E',
      handler: () => {
        void beginRenamePrompt();
      },
    });

    register(`${extensionId}:toggle-html`, {
      title: 'Toggle Rendered HTML',
      icon: 'icon:eye',
      shortcut: 'Mod+Shift+H',
      handler: () => {
        clipboardViewState.toggleHtmlView();
      },
    });

    register(`${extensionId}:open-browser`, {
      title: 'Open in Browser',
      label: 'Open in Browser',
      icon: 'icon:link',
      shortcut: 'Mod+O',
      handler: async () => {
        const item = clipboardViewState.selectedItem;
        if (!item) return;
        const text = (await clipboardViewState.getPlainText(item)).trim();
        if (/^https?:\/\/[^\s]+$/.test(text)) {
          await clipboardViewState.openerService?.openUrl(text);
        } else if (isImageOrSingleFile(item)) {
          await clipboardViewState.openSelectedItem();
        }
      },
    });

    register(`${extensionId}:reveal`, {
      title: platform === 'macos' ? 'Reveal in Finder' : 'Reveal File',
      label: platform === 'macos' ? 'Reveal in Finder' : 'Reveal File',
      icon: 'icon:folder',
      shortcut: 'Mod+R',
      handler: async () => {
        await clipboardViewState.revealSelectedItem();
      },
    });

    register(`${extensionId}:ocr`, {
      title: 'Copy Text from Image',
      label: 'Copy Text from Image',
      icon: 'icon:camera',
      shortcut: 'Mod+Shift+C',
      handler: async () => {
        const item = clipboardViewState.selectedItem;
        if (item && isImageItem(item)) {
          await clipboardViewState.copyTextFromImage(item);
        }
      },
    });

    register(`${extensionId}:save-snippet`, {
      title: 'Save as Snippet',
      icon: 'icon:scissors',
      shortcut: 'Mod+S',
      handler: async () => {
        const item = clipboardViewState.selectedItem;
        if (
          !item ||
          item.type === ClipboardItemType.Image ||
          item.type === ClipboardItemType.Files
        ) {
          return;
        }
        const expansion = await clipboardViewState.getPlainText(item);
        await snippets.openCreateForm({ expansion });
      },
    });

    register(`${extensionId}:ask-ai`, {
      title: 'Ask AI about this',
      icon: 'icon:ai-chat',
      shortcut: 'Mod+I',
      handler: async () => {
        const text = await assertTextSendable('Ask AI about this');
        if (text) {
          await ai.openChat(text);
        }
      },
    });

    register(`${extensionId}:clear-multi`, {
      title: 'Clear Selection',
      icon: 'icon:x',
      handler: () => {
        clipboardViewState.clearMultiSelect();
      },
    });

    register(`${extensionId}:delete`, {
      title: 'Delete',
      icon: 'icon:trash',
      shortcut: 'Control+X',
      confirm: true,
      destructive: true,
      handler: async () => {
        if (clipboardViewState.selectedItem) {
          await clipboardViewState.deleteItem(clipboardViewState.selectedItem.id);
        }
      },
    });

    register(`${extensionId}:clear-history`, {
      title: 'Clear History',
      icon: 'icon:trash',
      shortcut: 'Control+Shift+X',
      confirm: true,
      destructive: true,
      handler: async () => {
        await clipboardViewState.clearNonFavorites();
      },
    });
  }

  function unregisterActions() {
    for (const id of ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  function handleKeydown(event: KeyboardEvent | ViewKeyEvent, preventDefault?: () => void) {
    if (clipboardViewState.isRenaming) return;
    if (!clipboardViewState.filteredItems.length) return;

    if (
      (event.metaKey || event.ctrlKey) &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    ) {
      preventDefault?.();
      clipboardViewState.moveSelectionAndExtend(event.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }

    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      preventDefault?.();
      clipboardViewState.moveSelection(event.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }

    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      preventDefault?.();
      if (clipboardViewState.selectedIds.length > 1) {
        void clipboardViewState.pasteMergedSelection();
      } else if (clipboardViewState.selectedItem) {
        void clipboardViewState.handleItemAction(clipboardViewState.selectedItem, 'paste');
      }
    }
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    handleKeydown(event, () => {
      event.preventDefault();
      event.stopPropagation();
    });
  }

  function handleListScroll() {
    if (!listEl) return;
    const { scrollTop, scrollHeight, clientHeight } = listEl;
    if (scrollHeight - scrollTop - clientHeight < 120) {
      void onScrolledToEnd();
    }
  }

  // Lazy-fetch full item content when selection changes.
  $effect(() => {
    const item = selected;
    if (!item) {
      clipboardViewState.selectedFullItem = null;
      return;
    }
    clearTimeout(fullItemTimer);
    fullItemTimer = setTimeout(() => {
      void fetchFullItemForId(item.id).then((full) => {
        if (clipboardViewState.selectedItem?.id === item.id) {
          clipboardViewState.selectedFullItem = full;
        }
      });
    }, 30);
  });

  // Load file thumbnails when a `files` entry is selected.
  $effect(() => {
    const item = fullItem;
    if (!item || item.type !== ClipboardItemType.Files || item.redactedKinds?.length) {
      clearTimeout(fileThumbTimer);
      fileThumbnails = {};
      currentFilesContent = '';
      return;
    }
    const content = item.content ?? '';
    if (content === currentFilesContent) return;
    clearTimeout(fileThumbTimer);
    currentFilesContent = content;
    fileThumbnails = {};
    const paths = parseFilePaths(content);
    if (!paths.length || !clipboardViewState.filesService) return;
    const filesSvc = clipboardViewState.filesService;
    fileThumbTimer = setTimeout(() => {
      void loadFileThumbnails(paths, FILE_THUMB_DIM, (p, maxDim) =>
        filesSvc.thumbnail(p, { maxDim }),
      ).then((thumbs) => {
        if (currentFilesContent === content) fileThumbnails = thumbs;
      });
    }, 150);
  });

  // Fetch URL preview when a URL text item is selected.
  $effect(() => {
    const url = isUrl ? effectiveContent.trim() : '';
    if (!url || !clipboardViewState.networkService) {
      urlPreviewState = null;
      return;
    }
    let cancelled = false;
    urlPreviewState = { url, result: 'loading' };
    void fetchUrlContent(url, clipboardViewState.networkService, clipboardViewState.logService).then(
      (res) => {
        if (!cancelled) {
          urlPreviewState = { url, result: res };
          if (urlBlobUrl) URL.revokeObjectURL(urlBlobUrl);
          if (res.status === 'ok') {
            urlBlobUrl = URL.createObjectURL(new Blob([res.html], { type: 'text/html' }));
          } else {
            urlBlobUrl = '';
          }
        }
      },
    );
    return () => {
      cancelled = true;
    };
  });

  let stopSearchBar: (() => void) | undefined;
  let stopSearch: (() => void) | undefined;
  let stopKey: (() => void) | undefined;

  onMount(() => {
    void environment.getEnvironment().then((env) => {
      platform = env.platform as 'macos' | 'windows' | 'linux';
    });
    registerActions();
    stopSearchBar = searchBarAccessory.onChange((val) => {
      clipboardViewState.setTypeFilter(val);
    });
    stopSearch = onSearch((query) => {
      clipboardViewState.setSearch(query);
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        void onSearchChanged(query);
      }, 80);
    });
    stopKey = onKey((ev) => handleKeydown(ev));
    window.addEventListener('keydown', handleWindowKeydown);
    void onViewActivated();
  });

  onDestroy(() => {
    clearTimeout(searchDebounceTimer);
    clearTimeout(fullItemTimer);
    clearTimeout(fileThumbTimer);
    if (urlBlobUrl) URL.revokeObjectURL(urlBlobUrl);
    stopSearchBar?.();
    stopSearch?.();
    stopKey?.();
    window.removeEventListener('keydown', handleWindowKeydown);
    unregisterActions();
  });
</script>

<div class="clipboard-shell">
  <div class="list-pane" bind:this={listEl} onscroll={handleListScroll}>
    {#if clipboardViewState.isLoading && clipboardViewState.filteredItems.length === 0}
      <div class="empty-state">Loading clipboard history…</div>
    {:else if clipboardViewState.loadError}
      <div class="empty-state error">{clipboardViewState.errorMessage}</div>
    {:else if clipboardViewState.filteredItems.length === 0}
      <div class="empty-state">No clipboard items match your filter.</div>
    {:else}
      {#each clipboardViewState.filteredItems as item, idx (item.id)}
        {@const display = getItemDisplay(item, clipboardViewState.searchQuery)}
        {@const isSelected = item.id === selected?.id}
        {@const isMulti = clipboardViewState.isMultiSelected(item.id)}
        <button
          type="button"
          class="list-row"
          class:selected={isSelected}
          class:multi={isMulti}
          onclick={(e) => {
            if (e.metaKey || e.ctrlKey) {
              clipboardViewState.toggleMultiSelect(item.id);
            } else {
              clipboardViewState.setSelectedItem(idx);
            }
          }}
          ondblclick={() => void clipboardViewState.handleItemAction(item, 'paste')}
        >
          <span class="row-icon">
            <asyar-icon name={typeIcon(item.type)} size="14"></asyar-icon>
          </span>
          <span class="row-text">
            <span class="row-title">
              {#if display.titleChunks}
                {#each display.titleChunks as chunk}
                  {#if chunk.match}
                    <mark>{chunk.text}</mark>
                  {:else}
                    {chunk.text}
                  {/if}
                {/each}
              {:else}
                {display.title}
              {/if}
            </span>
            {#if item.sourceApp?.name}
              <span class="row-sub">{item.sourceApp.name}</span>
            {/if}
          </span>
          {#if item.favorite}
            <span class="pin-badge" title="Pinned">★</span>
          {/if}
        </button>
      {/each}
    {/if}
  </div>

  <div class="detail-pane">
    {#if selected}
      <div class="detail-body">
        {#if selected.type === ClipboardItemType.Image}
          {#if imageSrc}
            <img class="preview-image" src={imageSrc} alt="Clipboard" />
          {:else}
            <div class="empty-state">Loading image…</div>
          {/if}
        {:else if selected.type === ClipboardItemType.Files}
          {@const paths = parseFilePaths(effectiveContent)}
          <div class="files-list">
            {#each paths as p}
              <div class="file-row">
                {#if fileThumbnails[p]}
                  <img class="file-thumb" src={fileThumbnails[p] ?? ''} alt={fileNameOf(p)} />
                {/if}
                <div class="file-meta">
                  <div class="file-name">{fileNameOf(p)}</div>
                  <div class="file-path">{p}</div>
                </div>
              </div>
            {/each}
          </div>
        {:else if isUrl && urlPreviewState?.result && urlPreviewState.result !== 'loading' && urlPreviewState.result.status === 'ok' && urlBlobUrl}
          <iframe class="url-frame" title="URL Preview" src={urlBlobUrl} sandbox=""></iframe>
        {:else if selected.type === ClipboardItemType.Html && clipboardViewState.showRenderedHtml}
          <div class="text-preview">{effectiveContent}</div>
        {:else}
          <pre class="text-preview">{effectiveContent}</pre>
        {/if}
      </div>

      <div class="detail-meta">
        <span>{selected.type.toUpperCase()}</span>
        <span>•</span>
        <span>{formatDate(selected.createdAt)}</span>
        {#if selected.sourceApp?.name}
          <span>•</span>
          <span>{selected.sourceApp.name}</span>
        {/if}
        {#if clipboardViewState.selectedIds.length > 1}
          <span class="multi-pill">{clipboardViewState.selectedIds.length} selected</span>
        {/if}
      </div>
    {:else}
      <div class="empty-state">Select a clipboard item to preview</div>
    {/if}
  </div>
</div>

<style>
  .clipboard-shell {
    display: grid;
    grid-template-columns: 280px 1fr;
    height: 100vh;
    width: 100%;
    background: var(--bg-primary, #111);
    color: var(--text-primary, #f5f5f5);
    font-family: var(--font-sans, system-ui, sans-serif);
    overflow: hidden;
  }

  .list-pane {
    border-right: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .list-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    font-size: 13px;
  }

  .list-row:hover {
    background: var(--bg-hover, rgba(255, 255, 255, 0.06));
  }

  .list-row.selected {
    background: var(--bg-selected, rgba(255, 255, 255, 0.12));
  }

  .list-row.multi {
    outline: 1px solid var(--accent-primary, #60a5fa);
  }

  .row-icon {
    flex-shrink: 0;
    opacity: 0.7;
  }

  .row-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .row-title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row-title mark {
    background: rgba(250, 204, 21, 0.3);
    color: inherit;
    border-radius: 2px;
  }

  .row-sub {
    font-size: 11px;
    opacity: 0.55;
  }

  .pin-badge {
    font-size: 11px;
    color: var(--accent-primary, #facc15);
  }

  .rename-input {
    width: 100%;
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--accent-primary, #60a5fa);
    background: var(--bg-secondary, #1c1c1c);
    color: inherit;
    font-size: 13px;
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
    padding: 14px;
  }

  .text-preview {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 12.5px;
    line-height: 1.5;
  }

  .preview-image {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: 6px;
  }

  .files-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .file-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px;
    border-radius: 6px;
    background: var(--bg-secondary, rgba(255, 255, 255, 0.04));
  }

  .file-thumb {
    width: 44px;
    height: 44px;
    object-fit: cover;
    border-radius: 4px;
  }

  .file-name {
    font-size: 13px;
    font-weight: 500;
  }

  .file-path {
    font-size: 11px;
    opacity: 0.6;
    word-break: break-all;
  }

  .url-frame {
    width: 100%;
    height: 100%;
    border: none;
    border-radius: 6px;
    background: #fff;
  }

  .detail-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 11px;
    opacity: 0.65;
    border-top: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  }

  .multi-pill {
    margin-left: auto;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent-primary, #60a5fa);
    color: #000;
    font-weight: 600;
  }

  .empty-state {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-size: 13px;
    opacity: 0.6;
    padding: 16px;
    text-align: center;
  }
</style>

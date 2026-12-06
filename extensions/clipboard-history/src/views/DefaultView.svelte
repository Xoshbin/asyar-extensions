<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    ActionContext,
    ClipboardItemType,
    type ClipboardHistoryItem,
    type IActionService,
    type IAiService,
    type IEnvironmentService,
    type ISnippetsService,
    type IWebPreviewService,
    type WebPreviewResult,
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
  import {
    MAX_PREVIEW_CHARS,
    handleMarkdownCopyClick,
    highlightInElement,
    isContentTruncated,
    renderMarkdown,
    sanitizeHtml,
  } from 'asyar-sdk/preview';
  import {
    applyDropdownSelectionToQuery,
    buildClipboardAccessoryState,
    parseClipboardSearchQuery,
  } from '../queryFilterParser';
  import manifest from '../../manifest.json';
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
  const webPreview = context.getService<IWebPreviewService>('webPreview');

  let platform = $state<'macos' | 'windows' | 'linux'>('macos');
  let listEl = $state<HTMLDivElement | null>(null);
  let detailEl = $state<HTMLDivElement | null>(null);
  let previewContextMenu = $state<{
    x: number;
    y: number;
    path: string;
    isImage: boolean;
    item: ClipboardHistoryItem;
  } | null>(null);
  let contextMenuEl = $state<HTMLDivElement | null>(null);

  const FILTER_LABELS: Record<string, string> = {
    'features.clipboard.filter_all_types': 'All Types',
    'features.clipboard.filter_text': 'Text',
    'features.clipboard.filter_images': 'Images',
    'features.clipboard.filter_files': 'Files',
    'features.clipboard.filter_by_app': 'Filter by App',
    'features.clipboard.filter_all_apps': 'All Apps',
    'features.clipboard.filter_by_date': 'Filter by Date',
    'features.clipboard.filter_all_dates': 'Any Time',
    'features.clipboard.filter_date_today': 'Today',
    'features.clipboard.filter_date_yesterday': 'Yesterday',
    'features.clipboard.filter_date_7d': 'Last 7 Days',
    'features.clipboard.filter_date_30d': 'Last 30 Days',
  };
  const tFilter = (key: string) => FILTER_LABELS[key] ?? key;

  let fileThumbnails = $state<Record<string, string | null>>({});
  let currentFilesContent = '';
  const fullItemCache = new Map<string, ClipboardHistoryItem>();
  const thumbnailCache = new Map<string, Record<string, string | null>>();

  const MAX_URL_PREVIEW_CACHE = 12;
  const urlPreviewCache = new Map<string, WebPreviewResult>();
  let urlPreviewState = $state<{ url: string; result: WebPreviewResult | 'loading' } | null>(null);
  let htmlPreviewState = $state<{ id: string; result: WebPreviewResult | 'loading' } | null>(null);
  let loadedImageDims = $state<{ width: number; height: number } | null>(null);

  let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let fullItemTimer: ReturnType<typeof setTimeout> | undefined;
  let fileThumbTimer: ReturnType<typeof setTimeout> | undefined;

  const selected = $derived(clipboardViewState.selectedItem);
  const fullItem = $derived(clipboardViewState.selectedFullItem);
  const effectiveContent = $derived(
    (fullItem?.id === selected?.id ? fullItem?.content : undefined) ??
      selected?.content ??
      (selected?.type !== ClipboardItemType.Files && selected?.type !== ClipboardItemType.Image
        ? (selected?.preview ?? '')
        : ''),
  );
  const imageSrc = $derived(
    (fullItem?.id === selected?.id ? fullItem?.imageDataUrl : undefined) ??
      (effectiveContent.startsWith('data:') ? effectiveContent : ''),
  );
  const isUrl = $derived(
    selected?.type === ClipboardItemType.Text && /^https?:\/\/[^\s]+$/.test(effectiveContent.trim()),
  );
  const isUrlIframeVisible = $derived(
    Boolean(
      !selected?.redactedKinds?.length &&
        clipboardViewState.showRenderedHtml &&
        ((isUrl &&
          urlPreviewState?.result &&
          urlPreviewState.result !== 'loading' &&
          urlPreviewState.result.status === 'ok' &&
          urlPreviewState.result.previewUrl &&
          !urlPreviewState.result.isLikelySpa) ||
          (selected?.type === ClipboardItemType.Html &&
            htmlPreviewState?.result &&
            htmlPreviewState.result !== 'loading' &&
            htmlPreviewState.result.status === 'ok' &&
            htmlPreviewState.result.previewUrl)),
    ),
  );

  function formatBytes(bytes?: number): string | null {
    if (bytes == null || !Number.isFinite(bytes)) return null;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatTypeLabel(type: string): string {
    switch (type) {
      case ClipboardItemType.Image:
        return 'Image';
      case ClipboardItemType.Files:
        return 'Files';
      case ClipboardItemType.Html:
        return 'HTML';
      case ClipboardItemType.Rtf:
        return 'RTF';
      default:
        return 'Text';
    }
  }

  function timeGroupLabel(item: ClipboardHistoryItem): string {
    if (item.favorite) return 'Pinned';
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 86_400_000;
    const startOfWeek = startOfToday - 6 * 86_400_000;
    const startOfMonth = startOfToday - 29 * 86_400_000;
    if (item.createdAt >= startOfToday) return 'Today';
    if (item.createdAt >= startOfYesterday) return 'Yesterday';
    if (item.createdAt >= startOfWeek) return 'This Week';
    if (item.createdAt >= startOfMonth) return 'This Month';
    return 'Older';
  }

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
        return 'file-text';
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

  function handlePreviewCopy(event: ClipboardEvent) {
    const text = window.getSelection()?.toString();
    if (!text) return;
    event.preventDefault();
    event.clipboardData?.setData('text/plain', text);
  }

  function handleListScroll() {
    if (!listEl) return;
    const { scrollTop, scrollHeight, clientHeight } = listEl;
    if (scrollHeight - scrollTop - clientHeight < 120) {
      void onScrolledToEnd();
    }
  }

  // Scroll selected row into view and lazy-fetch full item content (with cache).
  $effect(() => {
    const item = selected;
    loadedImageDims = null;
    if (!item) {
      clipboardViewState.selectedFullItem = null;
      return;
    }

    queueMicrotask(() => {
      const row = listEl?.querySelector<HTMLElement>('.list-row.selected');
      row?.scrollIntoView({ block: 'nearest' });
    });

    const cached = fullItemCache.get(item.id);
    if (cached) {
      clipboardViewState.selectedFullItem = cached;
      return;
    }

    clearTimeout(fullItemTimer);
    fullItemTimer = setTimeout(() => {
      void fetchFullItemForId(item.id).then((full) => {
        if (full) {
          if (fullItemCache.size > 80) {
            const oldestKey = fullItemCache.keys().next().value;
            if (oldestKey) fullItemCache.delete(oldestKey);
          }
          fullItemCache.set(item.id, full);
        }
        if (clipboardViewState.selectedItem?.id === item.id) {
          clipboardViewState.selectedFullItem = full;
        }
      });
    }, 16);
  });

  // Load file thumbnails when a `files` entry is selected (with cache).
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

    const cachedThumbs = thumbnailCache.get(content);
    if (cachedThumbs) {
      fileThumbnails = cachedThumbs;
      return;
    }

    fileThumbnails = {};
    const paths = parseFilePaths(content);
    if (!paths.length || !clipboardViewState.filesService) return;
    const filesSvc = clipboardViewState.filesService;
    fileThumbTimer = setTimeout(() => {
      void loadFileThumbnails(paths, FILE_THUMB_DIM, (p, maxDim) =>
        filesSvc.thumbnail(p, { maxDim }),
      ).then((thumbs) => {
        if (thumbnailCache.size > 40) {
          const oldestKey = thumbnailCache.keys().next().value;
          if (oldestKey) thumbnailCache.delete(oldestKey);
        }
        thumbnailCache.set(content, thumbs);
        if (currentFilesContent === content) fileThumbnails = thumbs;
      });
    }, 60);
  });

  // Fetch URL preview via host-minted `asyar-preview://` when a URL text item is selected.
  $effect(() => {
    const url = isUrl && clipboardViewState.showRenderedHtml ? effectiveContent.trim() : '';
    if (!url || selected?.redactedKinds?.length) {
      urlPreviewState = null;
      return;
    }

    const cached = urlPreviewCache.get(url);
    if (cached) {
      urlPreviewState = { url, result: cached };
      return;
    }

    let cancelled = false;
    urlPreviewState = { url, result: 'loading' };
    void webPreview
      .createFromUrl(url, { timeout: 15_000 })
      .then((res) => {
        if (cancelled) {
          if (res.token) void webPreview.revoke(res.token);
          return;
        }
        if (res.status === 'ok' && res.token) {
          if (urlPreviewCache.size >= MAX_URL_PREVIEW_CACHE) {
            const oldestKey = urlPreviewCache.keys().next().value;
            if (oldestKey) {
              const evicted = urlPreviewCache.get(oldestKey);
              urlPreviewCache.delete(oldestKey);
              if (evicted?.token) void webPreview.revoke(evicted.token);
            }
          }
          urlPreviewCache.set(url, res);
        }
        urlPreviewState = { url, result: res };
      })
      .catch((err) => {
        if (cancelled) return;
        urlPreviewState = {
          url,
          result: { status: 'error', error: err instanceof Error ? err.message : String(err) },
        };
      });

    return () => {
      cancelled = true;
    };
  });

  // Render copied HTML items via host-minted `asyar-preview://` (offline CSP,
  // preserving inline <style> without weakening EXTENSION_CSP). Wait for
  // `fullItem.content` rather than caching the truncated `selected.preview`.
  $effect(() => {
    const item = selected;
    const full = fullItem;
    const html =
      item?.type === ClipboardItemType.Html &&
      clipboardViewState.showRenderedHtml &&
      full?.id === item.id
        ? (full.content ?? '')
        : '';
    if (!item || !html || item.redactedKinds?.length) {
      htmlPreviewState =
        item?.type === ClipboardItemType.Html &&
        clipboardViewState.showRenderedHtml &&
        !item.redactedKinds?.length &&
        full?.id !== item.id
          ? { id: item.id, result: 'loading' }
          : null;
      return;
    }

    const cacheKey = `html:${item.id}`;
    const cached = urlPreviewCache.get(cacheKey);
    if (cached) {
      htmlPreviewState = { id: item.id, result: cached };
      return;
    }

    let cancelled = false;
    htmlPreviewState = { id: item.id, result: 'loading' };
    void webPreview
      .createFromHtml(html)
      .then((res) => {
        if (cancelled) {
          if (res.token) void webPreview.revoke(res.token);
          return;
        }
        if (res.status === 'ok' && res.token) {
          if (urlPreviewCache.size >= MAX_URL_PREVIEW_CACHE) {
            const oldestKey = urlPreviewCache.keys().next().value;
            if (oldestKey) {
              const evicted = urlPreviewCache.get(oldestKey);
              urlPreviewCache.delete(oldestKey);
              if (evicted?.token) void webPreview.revoke(evicted.token);
            }
          }
          urlPreviewCache.set(cacheKey, res);
        }
        htmlPreviewState = { id: item.id, result: res };
      })
      .catch((err) => {
        if (cancelled) return;
        htmlPreviewState = {
          id: item.id,
          result: { status: 'error', error: err instanceof Error ? err.message : String(err) },
        };
      });

    return () => {
      cancelled = true;
    };
  });

  // Sync searchBarAccessory dropdown (Type, Filter by App, Filter by Date)
  // and dynamic buttonTitle with parsed query tokens and known source apps.
  let lastFilterKey = '';
  $effect(() => {
    const parsed = clipboardViewState.parsedQuery;
    const sourceApps = clipboardViewState.sourceApps;
    const filterKey = `${parsed.typeFilter}|${parsed.appFilter ?? ''}|${parsed.dateFilter ?? ''}|${sourceApps.length}`;
    if (filterKey === lastFilterKey) return;
    lastFilterKey = filterKey;
    const acc = buildClipboardAccessoryState(parsed, sourceApps, tFilter);
    void searchBarAccessory.set({
      options: acc.options,
      value: parsed.typeFilter,
      buttonTitle: acc.buttonTitle,
    });
  });

  // Highlight search terms inside the detail preview.
  $effect(() => {
    const query = clipboardViewState.parsedQuery.textQuery;
    const _id = selected?.id;
    const _fullId = fullItem?.id;
    const _rendered = clipboardViewState.showRenderedHtml;
    if (!detailEl) return;
    const timer = setTimeout(() => {
      if (!detailEl) return;
      for (const el of Array.from(
        detailEl.querySelectorAll<HTMLElement>('.text-preview, .html-preview, .md-content'),
      )) {
        highlightInElement(el, query);
      }
    }, 30);
    return () => clearTimeout(timer);
  });

  // Dismiss preview context menu when selected item changes.
  $effect(() => {
    const _id = selected?.id;
    previewContextMenu = null;
  });

  // Dismiss preview context menu on outside click, Escape, scroll, or blur.
  $effect(() => {
    if (!previewContextMenu) return;

    const handlePointerDown = (e: Event) => {
      if (contextMenuEl && e.target instanceof Node && !contextMenuEl.contains(e.target)) {
        previewContextMenu = null;
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        previewContextMenu = null;
      }
    };
    const dismiss = () => {
      previewContextMenu = null;
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('blur', dismiss);
    };
  });

  async function openPreviewContextMenu(
    e: MouseEvent,
    item: ClipboardHistoryItem,
    path: string | undefined,
    isImage: boolean,
  ): Promise<void> {
    e.preventDefault();
    e.stopPropagation();
    const resolvedPath =
      path && !path.startsWith('data:')
        ? path
        : ((await clipboardViewState.fetchFullItem(item.id))?.content ?? '');
    if (!resolvedPath || resolvedPath.startsWith('data:')) {
      previewContextMenu = null;
      return;
    }
    previewContextMenu = { x: e.clientX, y: e.clientY, path: resolvedPath, isImage, item };
    await tick();
    if (!contextMenuEl || !previewContextMenu) return;
    const rect = contextMenuEl.getBoundingClientRect();
    const pad = 8;
    const clampedX = Math.max(pad, Math.min(e.clientX, window.innerWidth - rect.width - pad));
    const clampedY = Math.max(pad, Math.min(e.clientY, window.innerHeight - rect.height - pad));
    if (clampedX !== previewContextMenu.x || clampedY !== previewContextMenu.y) {
      previewContextMenu = { ...previewContextMenu, x: clampedX, y: clampedY };
    }
    contextMenuEl.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }

  async function handleContextOpen(): Promise<void> {
    const menu = previewContextMenu;
    if (!menu) return;
    previewContextMenu = null;
    await clipboardViewState.openerService?.openPath(menu.path);
  }

  async function handleContextReveal(): Promise<void> {
    const menu = previewContextMenu;
    if (!menu) return;
    previewContextMenu = null;
    await clipboardViewState.openerService?.reveal(menu.path);
  }

  async function handleContextCopyText(): Promise<void> {
    const menu = previewContextMenu;
    if (!menu) return;
    previewContextMenu = null;
    await clipboardViewState.copyTextFromImage(menu.item);
  }

  function handleContextMenuKeydown(e: KeyboardEvent): void {
    if (!contextMenuEl) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const items = Array.from(contextMenuEl.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    let nextIndex = 0;
    if (e.key === 'ArrowDown') {
      nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % items.length;
    } else if (e.key === 'ArrowUp') {
      nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
    } else if (e.key === 'End') {
      nextIndex = items.length - 1;
    }
    items[nextIndex]?.focus();
  }

  async function copyCodeBlock(code: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        return true;
      }
    } catch {
      // Fall through to clipboardService fallback
    }
    if (clipboardViewState.clipboardService) {
      await clipboardViewState.clipboardService.writeToClipboard({
        id: `code-${Date.now()}`,
        type: ClipboardItemType.Text,
        content: code,
        createdAt: Date.now(),
        favorite: false,
      });
      return true;
    }
    return false;
  }

  let stopSearchBar: (() => void) | undefined;
  let stopSearch: (() => void) | undefined;
  let stopKey: (() => void) | undefined;

  onMount(() => {
    void environment.getEnvironment().then((env) => {
      platform = env.platform as 'macos' | 'windows' | 'linux';
    });
    registerActions();
    let accessoryReady = false;
    stopSearchBar = searchBarAccessory.onChange((val) => {
      if (!accessoryReady) {
        clipboardViewState.setTypeFilter(val);
        return;
      }
      const nextQuery = applyDropdownSelectionToQuery(clipboardViewState.searchQuery, val);
      const parsedNext = parseClipboardSearchQuery(nextQuery);
      clipboardViewState.setTypeFilter(parsedNext.typeFilter);
      clipboardViewState.setSearch(nextQuery);
      void searchBarAccessory.setQuery(nextQuery);
      void onSearchChanged(nextQuery);
    });
    accessoryReady = true;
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
    stopSearchBar?.();
    stopSearch?.();
    stopKey?.();
    window.removeEventListener('keydown', handleWindowKeydown);
    unregisterActions();
    for (const cached of urlPreviewCache.values()) {
      if (cached.token) void webPreview.revoke(cached.token);
    }
    urlPreviewCache.clear();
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
        {@const group = timeGroupLabel(item)}
        {@const prevGroup =
          idx > 0 ? timeGroupLabel(clipboardViewState.filteredItems[idx - 1]) : null}
        {#if group !== prevGroup}
          <div class="group-header">{group}</div>
        {/if}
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
            <asyar-icon name={typeIcon(item.type)} size="16"></asyar-icon>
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
          </span>
          {#if item.favorite}
            <span class="pin-badge" title="Pinned">
              <asyar-icon name="icon:pin" size="13"></asyar-icon>
            </span>
          {/if}
        </button>
      {/each}
    {/if}
  </div>

  <div class="detail-pane">
    {#if selected}
      <div
        class="detail-body"
        class:detail-body--iframe={isUrlIframeVisible}
        bind:this={detailEl}
        oncopy={handlePreviewCopy}
      >
        {#if selected.redactedKinds?.length}
          <div class="redacted-banner">
            Sensitive secret redacted ({selected.redactedKinds.join(', ')})
          </div>
        {/if}
        {#if selected.type === ClipboardItemType.Image}
          {#if imageSrc}
            <div class="image-stage">
              <img
                class="preview-image"
                src={imageSrc}
                alt="Clipboard"
                oncontextmenu={(e) =>
                  void openPreviewContextMenu(
                    e,
                    selected,
                    fullItem?.id === selected.id ? fullItem.content : selected.content,
                    true,
                  )}
                onload={(e) => {
                  const img = e.currentTarget as HTMLImageElement;
                  if (img.naturalWidth && img.naturalHeight) {
                    loadedImageDims = { width: img.naturalWidth, height: img.naturalHeight };
                  }
                }}
              />
            </div>
          {:else}
            <div class="empty-state">Loading image…</div>
          {/if}
        {:else if selected.type === ClipboardItemType.Files}
          {@const paths = parseFilePaths(effectiveContent)}
          {@const soloThumb =
            paths.length === 1 && IMAGE_EXT_RE.test(paths[0]) ? fileThumbnails[paths[0]] : null}
          {#if soloThumb}
            <div class="image-stage">
              <img
                class="preview-image"
                src={soloThumb}
                alt={fileNameOf(paths[0])}
                oncontextmenu={(e) =>
                  void openPreviewContextMenu(
                    e,
                    selected,
                    paths[0],
                    IMAGE_EXT_RE.test(paths[0]),
                  )}
                onload={(e) => {
                  const img = e.currentTarget as HTMLImageElement;
                  if (img.naturalWidth && img.naturalHeight) {
                    loadedImageDims = { width: img.naturalWidth, height: img.naturalHeight };
                  }
                }}
              />
            </div>
          {:else}
            <div class="files-list">
              {#each paths as p}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="file-row"
                  oncontextmenu={(e) =>
                    void openPreviewContextMenu(e, selected, p, IMAGE_EXT_RE.test(p))}
                >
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
          {/if}
        {:else if isUrl && clipboardViewState.showRenderedHtml}
          {#if urlPreviewState?.result === 'loading'}
            <div class="url-loading">
              <div class="url-progress-bar"><div class="url-progress-fill"></div></div>
              <div class="url-skeleton">
                <div class="skeleton-line" style="width: 55%;"></div>
                <div class="skeleton-line" style="width: 85%;"></div>
                <div class="skeleton-block"></div>
              </div>
            </div>
          {:else if urlPreviewState?.result && urlPreviewState.result.status === 'ok' && urlPreviewState.result.previewUrl && !urlPreviewState.result.isLikelySpa}
            <iframe
              class="url-iframe"
              src={urlPreviewState.result.previewUrl}
              sandbox=""
              tabindex="-1"
              title={urlPreviewState.result.title || effectiveContent.trim()}
            ></iframe>
          {:else}
            {@const previewMeta =
              urlPreviewState?.result && urlPreviewState.result !== 'loading'
                ? urlPreviewState.result
                : null}
            <div class="url-preview">
              <asyar-icon name="icon:link" size="28" class="url-icon"></asyar-icon>
              {#if previewMeta?.title}
                <div class="url-title">{previewMeta.title}</div>
              {/if}
              <div class="url-domain">
                {(() => {
                  try {
                    return new URL(effectiveContent.trim()).hostname;
                  } catch {
                    return effectiveContent.trim();
                  }
                })()}
              </div>
              {#if previewMeta?.description}
                <div class="url-description">{previewMeta.description}</div>
              {/if}
              <div class="url-full">{effectiveContent.trim()}</div>
            </div>
          {/if}
        {:else if selected.type === ClipboardItemType.Html}
          {#if clipboardViewState.showRenderedHtml}
            {#if htmlPreviewState?.result && htmlPreviewState.result !== 'loading' && htmlPreviewState.result.status === 'ok' && htmlPreviewState.result.previewUrl}
              <iframe
                class="url-iframe"
                src={htmlPreviewState.result.previewUrl}
                sandbox=""
                tabindex="-1"
                title={selected.customTitle || 'HTML Preview'}
              ></iframe>
            {:else if htmlPreviewState?.result === 'loading'}
              <div class="url-loading">
                <div class="url-progress-bar"><div class="url-progress-fill"></div></div>
              </div>
            {:else}
              <div class="html-preview">{@html sanitizeHtml(effectiveContent)}</div>
            {/if}
          {:else}
            <pre class="text-preview">{effectiveContent.slice(0, MAX_PREVIEW_CHARS)}</pre>
            {#if isContentTruncated(effectiveContent)}
              <div class="truncation-notice">
                Showing first {MAX_PREVIEW_CHARS.toLocaleString()} of {effectiveContent.length.toLocaleString()}
                characters
              </div>
            {/if}
          {/if}
        {:else if selected.type === ClipboardItemType.Rtf}
          <pre class="text-preview">{effectiveContent.slice(0, MAX_PREVIEW_CHARS)}</pre>
          {#if isContentTruncated(effectiveContent)}
            <div class="truncation-notice">
              Showing first {MAX_PREVIEW_CHARS.toLocaleString()} of {effectiveContent.length.toLocaleString()}
              characters
            </div>
          {/if}
        {:else if clipboardViewState.showRenderedHtml && !isUrl}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="md-content"
            onclick={(e) => void handleMarkdownCopyClick(e, copyCodeBlock)}
          >
            {@html renderMarkdown(effectiveContent)}
          </div>
          {#if isContentTruncated(effectiveContent)}
            <div class="truncation-notice">
              Showing first {MAX_PREVIEW_CHARS.toLocaleString()} of {effectiveContent.length.toLocaleString()}
              characters
            </div>
          {/if}
        {:else}
          <pre class="text-preview">{effectiveContent.slice(0, MAX_PREVIEW_CHARS)}</pre>
          {#if isContentTruncated(effectiveContent)}
            <div class="truncation-notice">
              Showing first {MAX_PREVIEW_CHARS.toLocaleString()} of {effectiveContent.length.toLocaleString()}
              characters
            </div>
          {/if}
        {/if}
      </div>

      {@const dims =
        selected.metadata?.width && selected.metadata?.height
          ? { width: selected.metadata.width, height: selected.metadata.height }
          : loadedImageDims}
      {@const sizeStr = formatBytes(selected.metadata?.sizeBytes)}
      {@const isTextLike =
        selected.type === ClipboardItemType.Text ||
        selected.type === ClipboardItemType.Html ||
        selected.type === ClipboardItemType.Rtf}
      <div class="info-panel">
        <div class="info-header">
          <span>Information</span>
          {#if clipboardViewState.selectedIds.length > 1}
            <span class="multi-pill">{clipboardViewState.selectedIds.length} selected</span>
          {/if}
        </div>
        <div class="info-rows">
          {#if selected.sourceApp?.name}
            <div class="info-row">
              <span class="info-label">Source</span>
              <span class="info-value">
                {#if selected.sourceApp.iconUrl}
                  <img class="source-icon" src={selected.sourceApp.iconUrl} alt="" />
                {/if}
                <span>{selected.sourceApp.name}</span>
              </span>
            </div>
          {/if}
          <div class="info-row">
            <span class="info-label">Type</span>
            <span class="info-value">{formatTypeLabel(selected.type)}</span>
          </div>
          {#if dims}
            <div class="info-row">
              <span class="info-label">Dimensions</span>
              <span class="info-value">{dims.width}×{dims.height}</span>
            </div>
          {/if}
          {#if sizeStr}
            <div class="info-row">
              <span class="info-label">Size</span>
              <span class="info-value">{sizeStr}</span>
            </div>
          {/if}
          {#if isTextLike && effectiveContent}
            <div class="info-row">
              <span class="info-label">Characters</span>
              <span class="info-value">{effectiveContent.length}</span>
            </div>
            <div class="info-row">
              <span class="info-label">Words</span>
              <span class="info-value">
                {effectiveContent.trim() ? effectiveContent.trim().split(/\s+/).length : 0}
              </span>
            </div>
          {/if}
          <div class="info-row">
            <span class="info-label">Copied</span>
            <span class="info-value">{formatDate(selected.createdAt)}</span>
          </div>
        </div>
      </div>
    {:else}
      <div class="empty-state">Select a clipboard item to preview</div>
    {/if}
  </div>

  {#if previewContextMenu}
    <div
      bind:this={contextMenuEl}
      class="preview-context-menu"
      role="menu"
      tabindex="-1"
      aria-label="Preview actions"
      style="top: {previewContextMenu.y}px; left: {previewContextMenu.x}px;"
      onkeydown={handleContextMenuKeydown}
      oncontextmenu={(e) => e.preventDefault()}
    >
      <button type="button" class="context-menu-item" role="menuitem" onclick={handleContextOpen}>
        <asyar-icon name="icon:external-link" size="14"></asyar-icon>
        <span>
          {previewContextMenu.isImage && platform === 'macos' ? 'Open in Preview' : 'Open'}
        </span>
      </button>
      <button type="button" class="context-menu-item" role="menuitem" onclick={handleContextReveal}>
        <asyar-icon name="icon:folder" size="14"></asyar-icon>
        <span>{platform === 'macos' ? 'Reveal in Finder' : 'Reveal File'}</span>
      </button>
      {#if previewContextMenu.isImage}
        <button
          type="button"
          class="context-menu-item"
          role="menuitem"
          onclick={handleContextCopyText}
        >
          <asyar-icon name="icon:camera" size="14"></asyar-icon>
          <span>Copy Text from Image</span>
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .clipboard-shell {
    display: grid;
    grid-template-columns: 38% 1fr;
    height: 100vh;
    width: 100%;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-ui);
    overflow: hidden;
  }

  .list-pane {
    border-right: 1px solid var(--separator);
    overflow-y: auto;
    padding: var(--space-2) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 2px;
    user-select: none;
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

  .list-row.multi {
    outline: 2px solid var(--accent-primary);
    outline-offset: -2px;
  }

  .row-icon {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
  }

  .row-text {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .row-title {
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: var(--font-weight-medium, 500);
  }

  .row-title mark {
    background: color-mix(in srgb, var(--accent-primary) 22%, transparent);
    color: var(--accent-primary);
    border-radius: 2px;
  }

  .pin-badge {
    display: inline-flex;
    align-items: center;
    color: var(--accent-primary);
    flex-shrink: 0;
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
    padding: var(--space-6);
  }

  .detail-body--iframe {
    padding: 0;
    overflow: hidden;
  }

  .url-iframe {
    width: 100%;
    height: 100%;
    border: none;
    display: block;
    background: #fff;
  }

  .redacted-banner {
    margin-bottom: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    font-size: var(--font-size-xs);
    background: color-mix(in srgb, var(--accent-warning, #f59e0b) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent-warning, #f59e0b) 35%, transparent);
    color: var(--accent-warning, #fbbf24);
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

  .image-stage {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    width: 100%;
  }

  .preview-image {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: var(--radius-md);
  }

  .group-header {
    padding: var(--space-3) var(--space-3) var(--space-1);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium, 500);
    color: var(--text-tertiary);
  }

  .files-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .file-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--bg-secondary);
  }

  .file-thumb {
    width: var(--size-sm, 28px);
    height: var(--size-sm, 28px);
    object-fit: cover;
    border-radius: var(--radius-xs);
  }

  .file-name {
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-medium, 500);
    color: var(--text-primary);
  }

  .file-path {
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
    word-break: break-all;
  }

  .url-loading {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .url-progress-bar {
    height: 2px;
    background: var(--bg-secondary);
    overflow: hidden;
  }

  .url-progress-fill {
    height: 100%;
    width: 40%;
    background: var(--accent-primary);
    animation: url-progress 1.2s ease-in-out infinite;
  }

  @keyframes url-progress {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(350%);
    }
  }

  .url-skeleton {
    padding: var(--space-6);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .skeleton-line {
    height: 14px;
    border-radius: var(--radius-xs);
    background: var(--bg-tertiary);
    animation: skeleton-pulse 1.5s ease-in-out infinite;
  }

  .skeleton-block {
    height: 80px;
    border-radius: var(--radius-sm);
    background: var(--bg-tertiary);
    animation: skeleton-pulse 1.5s ease-in-out infinite;
    animation-delay: 0.3s;
  }

  @keyframes skeleton-pulse {
    0%,
    100% {
      opacity: 0.4;
    }
    50% {
      opacity: 0.8;
    }
  }

  .url-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-4);
    height: 100%;
    padding: var(--space-6);
    text-align: center;
  }

  .url-icon {
    color: var(--accent-primary);
    opacity: 0.7;
  }

  .url-domain {
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .url-full {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
    word-break: break-all;
    max-width: 100%;
    padding: var(--space-2) var(--space-4);
    background: var(--bg-secondary);
    border-radius: var(--radius-sm);
  }

  .url-title {
    font-size: var(--font-size-md, 14px);
    font-weight: 600;
    color: var(--text-primary);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .url-description {
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
    max-width: 420px;
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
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

  .source-icon {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    object-fit: contain;
  }

  .multi-pill {
    margin-left: auto;
    padding: 1px 6px;
    border-radius: var(--radius-full, 999px);
    background: var(--accent-primary);
    color: var(--text-on-accent, #000);
    font-weight: 600;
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

  .truncation-notice {
    margin-top: var(--space-2);
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
    font-style: italic;
  }

  .preview-context-menu {
    position: fixed;
    min-width: 180px;
    padding: 4px;
    z-index: 1000;
    background: var(--bg-elevated, #1e1e20);
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
    border-radius: 8px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(16px);
  }

  .context-menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-primary, #f5f5f5);
    font-family: var(--font-ui, system-ui, sans-serif);
    font-size: 12px;
    text-align: left;
    cursor: default;
  }

  .context-menu-item:hover,
  .context-menu-item:focus-visible {
    background: var(--bg-hover, rgba(255, 255, 255, 0.1));
    outline: none;
  }
</style>

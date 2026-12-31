import {
  ClipboardItemType,
  type ClipboardCursor,
  type ClipboardFilter,
  type ClipboardHistoryItem,
  type ExtensionContext,
  type IClipboardHistoryService,
  type IFeedbackService,
  type IFilesService,
  type ILogService,
  type INetworkService,
  type IOpenerService,
  type IScreenService,
  type SourceAppSummary,
} from 'asyar-sdk/contracts';
import { parseClipboardSearchQuery } from './queryFilterParser';
import { IMAGE_EXT_RE, parseFilePaths } from './filePreview';

export function getItemTitle(item: {
  type: string;
  preview?: string;
  customTitle?: string;
}): string {
  if (item.customTitle?.trim()) {
    return item.customTitle.trim();
  }
  const preview = item.preview ?? '';
  if (!preview) {
    return item.type === 'image' ? 'Image' : item.type === 'files' ? 'Files' : 'Empty';
  }
  return preview.substring(0, 200).replace(/\n/g, ' ').trim() || 'Empty';
}

function shiftIndex(current: number, length: number, direction: 'up' | 'down'): number {
  if (length <= 0) return 0;
  if (direction === 'up') {
    return (current - 1 + length) % length;
  }
  return (current + 1) % length;
}

/** The two actions the Default Action preference chooses between. */
export type ItemAction = 'paste' | 'copy';

/** How one of the two item actions is offered in the action bar and panel. */
export interface ItemActionBinding {
  action: ItemAction;
  shortcut: 'Enter' | 'Mod+Enter';
  primary: boolean;
  run: () => Promise<void>;
}

function toPlainItem(item: ClipboardHistoryItem): ClipboardHistoryItem {
  return JSON.parse(JSON.stringify(item)) as ClipboardHistoryItem;
}

export class ClipboardViewStateClass {
  searchQuery = $state('');
  lastSearch = $state(Date.now());
  favorites = $state<ClipboardHistoryItem[]>([]);
  recent = $state<ClipboardHistoryItem[]>([]);
  searchResults = $state<ClipboardHistoryItem[] | null>(null);
  indexState = $state<'ready' | 'indexing'>('ready');
  nextOlderCursor = $state<ClipboardCursor | undefined>(undefined);
  activeFilter = $state<ClipboardFilter | undefined>(undefined);
  sourceApps = $state<SourceAppSummary[]>([]);

  items = $derived.by(() =>
    this.searchResults !== null ? this.searchResults : [...this.favorites, ...this.recent],
  );

  selectedItemId = $state<string | null>(null);
  isRenaming = $state(false);
  renamingItemId = $state<string | null>(null);
  selectedIds = $state<string[]>([]);

  parsedQuery = $derived(parseClipboardSearchQuery(this.searchQuery));

  filteredItems = $derived.by(() => {
    const parsed = this.parsedQuery;
    const effectiveType = parsed.typeFilter !== 'all' ? parsed.typeFilter : this.typeFilter;
    let result = this.items;

    if (effectiveType === 'text') {
      result = result.filter((i) => i.type === 'text' || i.type === 'html' || i.type === 'rtf');
    } else if (effectiveType === 'images') {
      result = result.filter((i) => i.type === 'image');
    } else if (effectiveType === 'files') {
      result = result.filter((i) => i.type === 'files');
    }

    if (parsed.appFilter) {
      const needle = parsed.appFilter.toLowerCase();
      result = result.filter((i) => {
        const name = (i.sourceApp?.name ?? '').toLowerCase();
        const bundleId = (i.sourceApp?.bundleId ?? '').toLowerCase();
        return name.includes(needle) || bundleId.includes(needle);
      });
    }

    const createdAfter = parsed.sqlFilter?.createdAfter;
    const createdBefore = parsed.sqlFilter?.createdBefore;
    if (createdAfter != null || createdBefore != null) {
      result = result.filter((i) => {
        if (createdAfter != null && i.createdAt < createdAfter) return false;
        if (createdBefore != null && i.createdAt > createdBefore) return false;
        return true;
      });
    }

    return result;
  });

  selectedIndex = $derived.by(() => {
    if (!this.selectedItemId || !this.filteredItems.length) return 0;
    const idx = this.filteredItems.findIndex((i) => i.id === this.selectedItemId);
    return idx >= 0 ? idx : 0;
  });

  selectedItem = $derived(this.filteredItems[this.selectedIndex] ?? null);
  selectedFullItem = $state<ClipboardHistoryItem | null>(null);

  multiSelectedItems = $derived.by(() => {
    return this.selectedIds
      .map((id) => this.filteredItems.find((i) => i.id === id))
      .filter((i): i is ClipboardHistoryItem => i != null);
  });

  isLoading = $state(true);
  loadError = $state(false);
  errorMessage = $state('');
  typeFilter = $state<string>('all');
  showRenderedHtml = $state(
    (() => {
      try {
        const v = localStorage.getItem('clipboard:showRendered');
        return v === null ? true : v === 'true';
      } catch {
        return true;
      }
    })(),
  );

  filtered = $derived(this.searchQuery.length > 0);

  clipboardService?: IClipboardHistoryService;
  logService?: ILogService;
  feedbackService?: IFeedbackService;
  networkService?: INetworkService;
  openerService?: IOpenerService;
  screenService?: IScreenService;
  filesService?: IFilesService;

  // Preference values are read through the context every time they are needed:
  // the SDK replaces the snapshot when the user changes a setting.
  #context?: ExtensionContext;
  #listingGeneration = 0;
  #loadingOlder = false;

  initializeServices(context: ExtensionContext) {
    this.#context = context;
    this.clipboardService = context.getService<IClipboardHistoryService>('clipboard');
    this.logService = context.getService<ILogService>('log');
    this.feedbackService = context.getService<IFeedbackService>('feedback');
    this.networkService = context.getService<INetworkService>('network');
    this.openerService = context.getService<IOpenerService>('opener');
    this.screenService = context.getService<IScreenService>('screen');
    this.filesService = context.getService<IFilesService>('files');
  }

  setSearch(query: string) {
    this.searchQuery = query;
    this.lastSearch = Date.now();
  }

  setTypeFilter(filter: string) {
    this.typeFilter = filter;
  }

  toggleHtmlView() {
    this.showRenderedHtml = !this.showRenderedHtml;
    try {
      localStorage.setItem('clipboard:showRendered', String(this.showRenderedHtml));
    } catch {
      // localStorage may not be available in test environments
    }
  }

  reset() {
    this.searchQuery = '';
    this.lastSearch = Date.now();
    this.selectedItemId = null;
    this.selectedIds = [];
    this.isLoading = true;
    this.loadError = false;
    this.errorMessage = '';
    this.typeFilter = 'all';
    this.showRenderedHtml = true;
  }

  setItems(newItems: ClipboardHistoryItem[]) {
    this.favorites = newItems.filter((i) => i.favorite);
    this.recent = newItems.filter((i) => !i.favorite);
    this.searchResults = null;
    const all = [...this.favorites, ...this.recent];
    this.selectedItemId = all.length > 0 ? all[0].id : null;
  }

  setSelectedItem(index: number) {
    const item = this.filteredItems[index];
    if (item) {
      this.selectedItemId = item.id;
    }
  }

  moveSelection(direction: 'up' | 'down') {
    const items = this.filteredItems;
    if (!items.length) return;
    const next = shiftIndex(this.selectedIndex, items.length, direction);
    this.selectedItemId = items[next].id;
  }

  toggleMultiSelect(id: string) {
    if (this.selectedIds.includes(id)) {
      this.selectedIds = this.selectedIds.filter((x) => x !== id);
    } else {
      this.selectedIds = [...this.selectedIds, id];
    }
    this.selectedItemId = id;
  }

  isMultiSelected(id: string): boolean {
    return this.selectedIds.includes(id);
  }

  clearMultiSelect() {
    this.selectedIds = [];
  }

  moveSelectionAndExtend(direction: 'up' | 'down') {
    const items = this.filteredItems;
    if (!items.length) return;
    if (this.selectedItemId && !this.selectedIds.includes(this.selectedItemId)) {
      this.selectedIds = [...this.selectedIds, this.selectedItemId];
    }
    this.moveSelection(direction);
    if (this.selectedItemId && !this.selectedIds.includes(this.selectedItemId)) {
      this.selectedIds = [...this.selectedIds, this.selectedItemId];
    }
  }

  setLoading(isLoading: boolean) {
    this.isLoading = isLoading;
  }

  setError(error: string | null) {
    this.loadError = !!error;
    this.errorMessage = error || '';
  }

  async loadInitial(limit = 100, filter?: ClipboardFilter): Promise<void> {
    if (!this.clipboardService) return;
    const generation = ++this.#listingGeneration;
    this.isLoading = true;
    this.loadError = false;
    try {
      const page = await this.clipboardService.listInitial(limit, filter);
      if (generation !== this.#listingGeneration) return;
      this.activeFilter = filter;
      this.favorites = page.favorites;
      this.recent = page.recent;
      this.searchResults = null;
      this.nextOlderCursor = page.nextCursor;
      const all = [...page.favorites, ...page.recent];
      if (!this.selectedItemId || !all.some((i) => i.id === this.selectedItemId)) {
        this.selectedItemId = all[0]?.id ?? null;
      }
    } catch (error) {
      if (generation === this.#listingGeneration) {
        this.setError(`Failed to load clipboard history: ${error}`);
      }
    } finally {
      if (generation === this.#listingGeneration) {
        this.isLoading = false;
      }
    }
  }

  async loadOlder(limit = 200): Promise<void> {
    if (!this.clipboardService || this.#loadingOlder || !this.nextOlderCursor) return;
    const generation = this.#listingGeneration;
    this.#loadingOlder = true;
    try {
      const page = await this.clipboardService.listOlder(
        this.nextOlderCursor,
        limit,
        this.activeFilter,
      );
      if (generation !== this.#listingGeneration) return;
      this.recent = [...this.recent, ...page.items];
      this.nextOlderCursor = page.nextCursor;
    } catch (error) {
      this.logService?.error(`Failed to load older clipboard items: ${error}`);
    } finally {
      this.#loadingOlder = false;
    }
  }

  async loadSourceApps(): Promise<void> {
    if (!this.clipboardService) return;
    try {
      this.sourceApps = await this.clipboardService.listSourceApps();
    } catch (error) {
      this.logService?.warn(`Failed to load source apps: ${error}`);
    }
  }

  async fetchFullItem(id: string): Promise<ClipboardHistoryItem | null> {
    if (!this.clipboardService) return null;
    try {
      return await this.clipboardService.getItem(id);
    } catch (error) {
      this.logService?.error(`Failed to fetch full item ${id}: ${error}`);
      return null;
    }
  }

  /**
   * The item with its content, for acting on it. Copying or pasting an item
   * makes the host store it again under a new id, so a row from a list loaded
   * before that points at nothing: reload the list and use the row that
   * replaced it.
   */
  async resolveFullItem(item: ClipboardHistoryItem): Promise<ClipboardHistoryItem | null> {
    if (item.content) return item;
    const full = await this.fetchFullItem(item.id);
    if (full) return full;

    const wasSelected = this.selectedItemId === item.id;
    await this.refreshHistory();
    const replacement = [...this.favorites, ...this.recent].find(
      (candidate) =>
        candidate.id !== item.id &&
        candidate.type === item.type &&
        candidate.preview === item.preview,
    );
    if (!replacement) return null;
    if (wasSelected) this.selectedItemId = replacement.id;
    return replacement.content ? replacement : this.fetchFullItem(replacement.id);
  }

  async clearNonFavorites(): Promise<boolean> {
    if (!this.clipboardService) return false;
    try {
      const ok = await this.clipboardService.clearNonFavorites();
      if (ok) {
        await this.loadInitial(100, this.parsedQuery.sqlFilter);
      }
      return ok;
    } catch (error) {
      this.logService?.error(`Error clearing non-favorites: ${error}`);
      return false;
    }
  }

  async toggleFavorite(itemId: string): Promise<boolean> {
    if (!this.clipboardService) return false;
    try {
      const ok = await this.clipboardService.toggleItemFavorite(itemId);
      if (ok) {
        await this.loadInitial(100, this.parsedQuery.sqlFilter);
      }
      return ok;
    } catch (error) {
      this.logService?.error(`Error toggling favorite for ${itemId}: ${error}`);
      return false;
    }
  }

  startRename(item?: ClipboardHistoryItem | null) {
    const target = item ?? this.selectedItem;
    if (!target) return;
    this.renamingItemId = target.id;
    this.isRenaming = true;
  }

  cancelRename() {
    this.isRenaming = false;
    this.renamingItemId = null;
  }

  async saveRename(newTitle: string) {
    if (!this.renamingItemId) return;
    const id = this.renamingItemId;
    try {
      const ok = await this.setCustomTitle(id, newTitle);
      if (!ok) {
        await this.feedbackService?.showHUD('Failed to rename item');
      }
    } finally {
      this.cancelRename();
    }
  }

  async setCustomTitle(itemId: string, title?: string | null): Promise<boolean> {
    if (!this.clipboardService) return false;
    try {
      const ok = await this.clipboardService.setItemCustomTitle(itemId, title);
      if (ok) {
        const trimmed = title?.trim() || undefined;
        const patch = (list: ClipboardHistoryItem[]) =>
          list.map((i) => (i.id === itemId ? { ...i, customTitle: trimmed } : i));
        this.favorites = patch(this.favorites);
        this.recent = patch(this.recent);
        if (this.searchResults) {
          this.searchResults = patch(this.searchResults);
        }
        if (this.selectedFullItem?.id === itemId) {
          this.selectedFullItem = { ...this.selectedFullItem, customTitle: trimmed };
        }
      }
      return ok;
    } catch (error) {
      this.logService?.error(`Error setting custom title for ${itemId}: ${error}`);
      return false;
    }
  }

  async deleteItem(itemId: string): Promise<boolean> {
    if (!this.clipboardService) return false;
    try {
      const result = await this.clipboardService.deleteItem(itemId);
      if (result) {
        this.favorites = this.favorites.filter((i) => i.id !== itemId);
        this.recent = this.recent.filter((i) => i.id !== itemId);
        if (this.searchResults) {
          this.searchResults = this.searchResults.filter((i) => i.id !== itemId);
        }
        this.selectedIds = this.selectedIds.filter((id) => id !== itemId);
        if (this.selectedItemId === itemId) {
          this.selectedItemId = this.filteredItems[0]?.id ?? null;
        }
      }
      return result;
    } catch (error) {
      this.logService?.error(`Error deleting item ${itemId}: ${error}`);
      return false;
    }
  }

  async getPlainText(item: ClipboardHistoryItem): Promise<string> {
    const source = item.content ? item : await this.fetchFullItem(item.id);
    if (!source || !this.clipboardService) return '';

    if (source.type === ClipboardItemType.Html) {
      return this.clipboardService.stripHtml(source.content || '');
    }
    if (source.type === ClipboardItemType.Rtf) {
      return this.clipboardService.stripRtf(source.content || '');
    }
    return source.content || '';
  }

  async pasteAsPlainText() {
    const item = this.selectedItem;
    if (!item || !this.clipboardService) return;

    try {
      const source = await this.resolveFullItem(item);
      if (!source) return;
      const plainText = await this.getPlainText(source);
      await this.clipboardService.pasteItem({
        ...toPlainItem(source),
        type: ClipboardItemType.Text,
        content: plainText,
      });
    } catch (error) {
      this.logService?.error(`Failed to paste as plain text: ${error}`);
      await this.feedbackService?.report({
        kind: 'clipboard/paste-failed',
        severity: 'error',
        retryable: false,
        developerDetail: String(error),
      });
    }
  }

  async pasteMergedSelection() {
    if (!this.clipboardService || this.selectedIds.length < 2) return;
    try {
      const res = await this.clipboardService.pasteMerged(this.selectedIds);
      if (!res.pasted) {
        if (res.skippedCount > 0) {
          await this.feedbackService?.report({
            kind: 'manual',
            severity: 'warning',
            retryable: false,
            context: {
              message: `Skipped ${res.skippedCount} non-text item(s); nothing to merge-paste`,
            },
          });
        }
        return;
      }
      this.clearMultiSelect();
      if (res.skippedCount > 0) {
        await this.feedbackService?.report({
          kind: 'manual',
          severity: 'warning',
          retryable: false,
          context: {
            message: `Merged selection (${res.skippedCount} non-text item(s) skipped)`,
          },
        });
      }
    } catch (error) {
      this.logService?.error(`Failed to paste merged selection: ${error}`);
      await this.feedbackService?.report({
        kind: 'clipboard/paste-failed',
        severity: 'error',
        retryable: false,
        developerDetail: String(error),
      });
    }
  }

  #preference(name: string): unknown {
    return this.#context?.preferences?.values?.[name];
  }

  /** The action `Enter` and double-click run. Anything but `copy` means paste. */
  getDefaultAction(): ItemAction {
    return this.#preference('defaultAction') === 'copy' ? 'copy' : 'paste';
  }

  getAlternateAction(): ItemAction {
    return this.getDefaultAction() === 'copy' ? 'paste' : 'copy';
  }

  /**
   * Run the default action. Without `item` it acts on the current selection;
   * with `item` (a double-clicked row) it acts on that item alone.
   */
  async runDefaultAction(item?: ClipboardHistoryItem) {
    await this.#runItemAction(this.getDefaultAction(), item);
  }

  /** Run the action that is not the default one (`Mod+Enter`). */
  async runAlternateAction(item?: ClipboardHistoryItem) {
    await this.#runItemAction(this.getAlternateAction(), item);
  }

  /** Paste and Copy as they should be registered, default action first. */
  getItemActionBindings(): ItemActionBinding[] {
    return [
      {
        action: this.getDefaultAction(),
        shortcut: 'Enter',
        primary: true,
        run: () => this.runDefaultAction(),
      },
      {
        action: this.getAlternateAction(),
        shortcut: 'Mod+Enter',
        primary: false,
        run: () => this.runAlternateAction(),
      },
    ];
  }

  async #runItemAction(action: ItemAction, item?: ClipboardHistoryItem) {
    if (action === 'paste') {
      if (!item && this.selectedIds.length > 1) {
        await this.pasteMergedSelection();
        return;
      }
      const target = item ?? this.selectedItem;
      if (target) await this.handleItemAction(target, 'paste');
      return;
    }
    // Copy acts on one item; with a multi-selection that is the focused one.
    const target = item ?? this.selectedItem;
    if (target) await this.copyItem(target);
  }

  async handleItemAction(item: ClipboardHistoryItem, action: 'paste' | 'select') {
    if (!item?.id || !this.clipboardService) return;

    if (action === 'select') {
      this.selectedItemId = item.id;
      return;
    }

    try {
      const payload = await this.resolveFullItem(item);
      if (payload) {
        await this.clipboardService.pasteItem(toPlainItem(payload));
      }
    } catch (error) {
      this.logService?.error(`Failed to handle item action: ${error}`);
      await this.feedbackService?.report({
        kind: 'clipboard/paste-failed',
        severity: 'error',
        retryable: false,
        developerDetail: String(error),
      });
    }
  }

  async copyItem(item: ClipboardHistoryItem): Promise<boolean> {
    if (!item?.id || !this.clipboardService) return false;
    try {
      const payload = await this.resolveFullItem(item);
      if (!payload) return false;
      await this.clipboardService.writeToClipboard(toPlainItem(payload));
      if (this.#preference('showCopyConfirmation') !== false) {
        // The confirmation closes the launcher itself.
        await this.feedbackService?.showHUD('Copied to Clipboard');
      } else {
        this.#context?.hideLauncher();
      }
      return true;
    } catch (error) {
      this.logService?.error(`Failed to copy clipboard item: ${error}`);
      await this.feedbackService?.report({
        kind: 'clipboard/copy-failed',
        severity: 'error',
        retryable: false,
        developerDetail: String(error),
      });
      return false;
    }
  }

  async getPreviewTarget(
    item?: ClipboardHistoryItem | null,
  ): Promise<{ path: string; isImage: boolean } | null> {
    const targetItem = item ?? this.selectedItem;
    if (!targetItem) return null;

    if (targetItem.type === ClipboardItemType.Image) {
      const path = targetItem.content ?? (await this.fetchFullItem(targetItem.id))?.content;
      if (!path || path.startsWith('data:')) return null;
      return { path, isImage: true };
    }

    if (targetItem.type === ClipboardItemType.Files) {
      const content = targetItem.content ?? (await this.fetchFullItem(targetItem.id))?.content;
      const paths = parseFilePaths(content);
      if (paths.length === 1 && !paths[0].startsWith('data:')) {
        return {
          path: paths[0],
          isImage: IMAGE_EXT_RE.test(paths[0]),
        };
      }
    }

    return null;
  }

  async openSelectedItem(): Promise<void> {
    const target = await this.getPreviewTarget();
    if (!target || !this.openerService) return;
    try {
      await this.openerService.openPath(target.path);
    } catch (error) {
      this.logService?.error(`Failed to open file ${target.path}: ${error}`);
      await this.feedbackService?.report({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: `Failed to open ${target.path}` },
      });
    }
  }

  async revealSelectedItem(): Promise<void> {
    const target = await this.getPreviewTarget();
    if (!target || !this.openerService) return;
    try {
      await this.openerService.reveal(target.path);
    } catch (error) {
      this.logService?.error(`Failed to reveal file ${target.path}: ${error}`);
      await this.feedbackService?.report({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: `Failed to reveal ${target.path}` },
      });
    }
  }

  async copyTextFromImage(item: ClipboardHistoryItem): Promise<boolean> {
    const target = await this.getPreviewTarget(item);
    const path = target?.path ?? item.content ?? (await this.fetchFullItem(item.id))?.content;
    if (!path || !this.screenService || !this.clipboardService) return false;
    try {
      const text = await this.screenService.recognizeImageFile(path);
      if (text && text.trim()) {
        await this.clipboardService.writeToClipboard({
          id: `ocr-${item.id}`,
          type: ClipboardItemType.Text,
          content: text.trim(),
          createdAt: Date.now(),
          favorite: false,
        });
        await this.feedbackService?.showHUD('Text copied from image');
        return true;
      }
      await this.feedbackService?.showHUD('No text found in image');
      return false;
    } catch (error) {
      this.logService?.error(`Failed to copy text from image: ${error}`);
      await this.feedbackService?.report({
        kind: 'clipboard/copy-failed',
        severity: 'error',
        retryable: false,
        developerDetail: String(error),
      });
      return false;
    }
  }

  async refreshHistory() {
    await this.loadInitial(100, this.parsedQuery.sqlFilter);
  }

  /**
   * Select the most recent visible item, as a freshly opened view would if it
   * had no favorites: those are listed first but are not what was just copied.
   */
  selectNewest() {
    const visible = this.filteredItems;
    const newest =
      this.searchResults !== null ? visible[0] : (visible.find((i) => !i.favorite) ?? visible[0]);
    this.selectedItemId = newest?.id ?? null;
  }
}

export const clipboardViewState = new ClipboardViewStateClass();

export async function onViewActivated(): Promise<void> {
  void clipboardViewState.loadSourceApps();
  if (clipboardViewState.favorites.length === 0 && clipboardViewState.recent.length === 0) {
    await clipboardViewState.loadInitial(100);
  }
}

export async function onSearchChanged(query: string): Promise<void> {
  const clipboard = clipboardViewState.clipboardService;
  if (!clipboard) return;
  try {
    const parsed = parseClipboardSearchQuery(query);
    clipboardViewState.setTypeFilter(parsed.typeFilter);
    const filter = parsed.sqlFilter;

    if (!parsed.textQuery) {
      clipboardViewState.searchResults = null;
      if (parsed.hasActiveFilter && filter) {
        await clipboardViewState.loadInitial(100, filter);
      } else if (clipboardViewState.activeFilter) {
        await clipboardViewState.loadInitial(100);
      }
      return;
    }

    const res = await clipboard.search(parsed.textQuery, 50, filter);
    clipboardViewState.searchResults = res.items;
    clipboardViewState.indexState = res.indexState;
  } catch (err) {
    await clipboardViewState.feedbackService?.report({
      kind: 'clipboard/search-failed',
      severity: 'error',
      retryable: false,
      developerDetail: String(err),
    });
  }
}

/**
 * The launcher came back with this view still mounted: the list on screen is
 * as old as the last load, so replace it and start from the newest item.
 */
export async function onViewShown(): Promise<void> {
  if (clipboardViewState.isRenaming) return;
  if (clipboardViewState.parsedQuery.textQuery) {
    await onSearchChanged(clipboardViewState.searchQuery);
  } else {
    await clipboardViewState.refreshHistory();
  }
  clipboardViewState.selectNewest();
}

export async function onScrolledToEnd(): Promise<void> {
  if (clipboardViewState.searchResults !== null) return;
  if (!clipboardViewState.nextOlderCursor) return;
  await clipboardViewState.loadOlder(200);
}

export async function fetchFullItemForId(id: string): Promise<ClipboardHistoryItem | null> {
  return clipboardViewState.fetchFullItem(id);
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ClipboardItemType,
  type ClipboardHistoryItem,
  type IClipboardHistoryService,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import en from './locales/en.json';
import { ClipboardViewStateClass, clipboardViewState, onViewShown } from './state.svelte';

type Mock = ReturnType<typeof vi.fn>;

function makeItem(overrides: Partial<ClipboardHistoryItem> = {}): ClipboardHistoryItem {
  return {
    id: overrides.id ?? 'item-1',
    type: overrides.type ?? ClipboardItemType.Text,
    content: overrides.content ?? 'hello world',
    preview: overrides.preview ?? 'hello world',
    createdAt: overrides.createdAt ?? Date.now(),
    favorite: overrides.favorite ?? false,
    ...overrides,
  };
}

// Only methods that exist on the SDK clipboard service can be mocked here.
type ClipboardMethod = Extract<
  keyof IClipboardHistoryService,
  | 'listInitial'
  | 'listOlder'
  | 'search'
  | 'listSourceApps'
  | 'getItem'
  | 'pasteItem'
  | 'pasteMerged'
  | 'writeToClipboard'
  | 'toggleItemFavorite'
  | 'deleteItem'
  | 'clearNonFavorites'
  | 'setItemCustomTitle'
  | 'stripHtml'
  | 'stripRtf'
>;

describe('ClipboardViewStateClass', () => {
  let state: ClipboardViewStateClass;
  let mockClipboard: Record<ClipboardMethod, Mock>;
  let mockFeedback: Record<string, Mock>;
  let mockOpener: Record<string, Mock>;
  let mockScreen: Record<string, Mock>;
  let preferenceValues: Record<string, unknown>;
  let hideLauncher: Mock;

  beforeEach(() => {
    state = new ClipboardViewStateClass();
    mockClipboard = {
      listInitial: vi.fn().mockResolvedValue({ favorites: [], recent: [] }),
      listOlder: vi.fn().mockResolvedValue({ items: [] }),
      search: vi.fn().mockResolvedValue({ items: [], indexState: 'ready' }),
      listSourceApps: vi.fn().mockResolvedValue([]),
      getItem: vi.fn().mockResolvedValue(null),
      pasteItem: vi.fn().mockResolvedValue(undefined),
      pasteMerged: vi.fn().mockResolvedValue({ pasted: true, skippedCount: 0 }),
      writeToClipboard: vi.fn().mockResolvedValue(undefined),
      toggleItemFavorite: vi.fn().mockResolvedValue(true),
      deleteItem: vi.fn().mockResolvedValue(true),
      clearNonFavorites: vi.fn().mockResolvedValue(true),
      setItemCustomTitle: vi.fn().mockResolvedValue(true),
      stripHtml: vi.fn(async (s: string) => s.replace(/<[^>]+>/g, '')),
      stripRtf: vi.fn(async (s: string) => s),
    };
    mockFeedback = {
      showHUD: vi.fn().mockResolvedValue(undefined),
      report: vi.fn().mockResolvedValue(undefined),
    };
    mockOpener = {
      openUrl: vi.fn().mockResolvedValue(undefined),
      openPath: vi.fn().mockResolvedValue(undefined),
      reveal: vi.fn().mockResolvedValue(undefined),
    };
    mockScreen = {
      recognizeImageFile: vi.fn().mockResolvedValue('detected text'),
    };

    preferenceValues = {};
    hideLauncher = vi.fn();
    state.initializeServices({
      hideLauncher,
      // The SDK replaces the snapshot object on every change, so expose it
      // through a getter instead of handing over one fixed object.
      preferences: {
        get values() {
          return preferenceValues;
        },
      },
      getService: (name: string) => {
        if (name === 'clipboard') return mockClipboard;
        if (name === 'feedback') return mockFeedback;
        if (name === 'opener') return mockOpener;
        if (name === 'screen') return mockScreen;
        return null;
      },
    } as never);
  });

  it('parses app and date tokens from searchQuery', () => {
    state.setSearch('app:"VS Code" date:7d hello');
    expect(state.parsedQuery.appFilter).toBe('VS Code');
    expect(state.parsedQuery.dateFilter).toBe('7d');
    expect(state.parsedQuery.textQuery).toBe('hello');
  });

  it('unwraps Proxy objects before passing item to pasteItem', async () => {
    const raw = makeItem({ id: 'p-1', content: 'copied text' });
    const proxy = new Proxy(raw, {});
    await state.handleItemAction(proxy, 'paste');
    expect(mockClipboard.pasteItem).toHaveBeenCalledTimes(1);
    const arg = mockClipboard.pasteItem.mock.calls[0][0];
    expect(() => structuredClone(arg)).not.toThrow();
  });

  it('pasteAsPlainText strips HTML tags before pasting', async () => {
    const item = makeItem({
      id: 'h-1',
      type: ClipboardItemType.Html,
      content: '<b>bold</b> and <i>italic</i>',
    });
    state.recent = [item];
    state.setSelectedItem(0);
    await state.pasteAsPlainText();
    expect(mockClipboard.pasteItem).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ClipboardItemType.Text,
        content: 'bold and italic',
      }),
    );
  });

  it('getPreviewTarget resolves image path and single file path', async () => {
    const imgItem = makeItem({
      id: 'img-1',
      type: ClipboardItemType.Image,
      content: '/tmp/shot.png',
    });
    expect(await state.getPreviewTarget(imgItem)).toEqual({
      path: '/tmp/shot.png',
      isImage: true,
    });

    const dataItem = makeItem({
      id: 'img-2',
      type: ClipboardItemType.Image,
      content: 'data:image/png;base64,AAA',
    });
    expect(await state.getPreviewTarget(dataItem)).toBeNull();

    const fileItem = makeItem({
      id: 'file-1',
      type: ClipboardItemType.Files,
      content: '["/tmp/doc.pdf"]',
    });
    expect(await state.getPreviewTarget(fileItem)).toEqual({
      path: '/tmp/doc.pdf',
      isImage: false,
    });
  });

  it('copyTextFromImage runs OCR and writes recognized text', async () => {
    const imgItem = makeItem({
      id: 'ocr-1',
      type: ClipboardItemType.Image,
      content: '/tmp/shot.png',
    });
    const ok = await state.copyTextFromImage(imgItem);
    expect(ok).toBe(true);
    expect(mockScreen.recognizeImageFile).toHaveBeenCalledWith('/tmp/shot.png');
    expect(mockClipboard.writeToClipboard).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ClipboardItemType.Text,
        content: 'detected text',
      }),
    );
  });

  it('toggleHtmlView flips showRenderedHtml', () => {
    const initial = state.showRenderedHtml;
    state.toggleHtmlView();
    expect(state.showRenderedHtml).toBe(!initial);
  });

  describe('default and alternate actions', () => {
    function selectSingle(overrides: Partial<ClipboardHistoryItem> = {}) {
      const item = makeItem({ id: 's-1', content: 'single item', ...overrides });
      state.recent = [item];
      state.setSelectedItem(0);
      return item;
    }

    function expectPasted(id: string) {
      expect(mockClipboard.pasteItem).toHaveBeenCalledTimes(1);
      expect(mockClipboard.pasteItem).toHaveBeenCalledWith(expect.objectContaining({ id }));
      expect(mockClipboard.writeToClipboard).not.toHaveBeenCalled();
    }

    function expectCopied(id: string) {
      expect(mockClipboard.writeToClipboard).toHaveBeenCalledTimes(1);
      expect(mockClipboard.writeToClipboard).toHaveBeenCalledWith(expect.objectContaining({ id }));
      expect(mockClipboard.pasteItem).not.toHaveBeenCalled();
    }

    it('default paste: the default action pastes the selected item', async () => {
      preferenceValues = { defaultAction: 'paste' };
      selectSingle();
      await state.runDefaultAction();
      expectPasted('s-1');
    });

    it('default paste: the alternate action copies the selected item', async () => {
      preferenceValues = { defaultAction: 'paste' };
      selectSingle();
      await state.runAlternateAction();
      expectCopied('s-1');
    });

    it('default copy: the default action copies the selected item', async () => {
      preferenceValues = { defaultAction: 'copy' };
      selectSingle();
      await state.runDefaultAction();
      expectCopied('s-1');
    });

    it('default copy: the alternate action pastes the selected item', async () => {
      preferenceValues = { defaultAction: 'copy' };
      selectSingle();
      await state.runAlternateAction();
      expectPasted('s-1');
    });

    it.each([
      ['missing', {}],
      ['unknown', { defaultAction: 'select' }],
      ['not a string', { defaultAction: true }],
    ])('a %s Default Action value behaves as paste', async (_label, values) => {
      preferenceValues = values;
      selectSingle();
      await state.runDefaultAction();
      expectPasted('s-1');
      mockClipboard.pasteItem.mockClear();
      await state.runAlternateAction();
      expect(mockClipboard.writeToClipboard).toHaveBeenCalledWith(
        expect.objectContaining({ id: 's-1' }),
      );
      expect(mockClipboard.pasteItem).not.toHaveBeenCalled();
    });

    it('works before preferences are available on the context', async () => {
      const bare = new ClipboardViewStateClass();
      bare.initializeServices({
        getService: (name: string) => (name === 'clipboard' ? mockClipboard : null),
      } as never);
      bare.recent = [makeItem({ id: 'b-1' })];
      bare.setSelectedItem(0);
      await bare.runDefaultAction();
      expectPasted('b-1');
    });

    it('a preference change takes effect on the next action', async () => {
      preferenceValues = { defaultAction: 'paste' };
      selectSingle();
      await state.runDefaultAction();
      expectPasted('s-1');

      mockClipboard.pasteItem.mockClear();
      preferenceValues = { defaultAction: 'copy' };
      await state.runDefaultAction();
      expectCopied('s-1');
    });

    it('runs the default action on an explicitly given item (double-click)', async () => {
      preferenceValues = { defaultAction: 'copy' };
      selectSingle();
      const clicked = makeItem({ id: 'clicked', content: 'clicked item' });
      await state.runDefaultAction(clicked);
      expectCopied('clicked');
    });

    it('does nothing when no item is selected', async () => {
      await state.runDefaultAction();
      await state.runAlternateAction();
      expect(mockClipboard.pasteItem).not.toHaveBeenCalled();
      expect(mockClipboard.writeToClipboard).not.toHaveBeenCalled();
      expect(hideLauncher).not.toHaveBeenCalled();
    });

    describe('copy', () => {
      it('shows the confirmation, which closes the launcher, when the checkbox is on', async () => {
        preferenceValues = { defaultAction: 'copy', showCopyConfirmation: true };
        selectSingle();
        await state.runDefaultAction();
        expectCopied('s-1');
        expect(hideLauncher).not.toHaveBeenCalled();
        expect(mockFeedback.showHUD).toHaveBeenCalledTimes(1);
        expect(mockFeedback.showHUD).toHaveBeenCalledWith('Copied to Clipboard');
        expect(mockFeedback.report).not.toHaveBeenCalled();
      });

      it('shows the confirmation when the checkbox was never set', async () => {
        preferenceValues = {};
        selectSingle();
        await state.runAlternateAction();
        expect(hideLauncher).not.toHaveBeenCalled();
        expect(mockFeedback.showHUD).toHaveBeenCalledWith('Copied to Clipboard');
      });

      it('closes the launcher and shows no confirmation when the checkbox is off', async () => {
        preferenceValues = { defaultAction: 'copy', showCopyConfirmation: false };
        selectSingle();
        await state.runDefaultAction();
        expectCopied('s-1');
        expect(hideLauncher).toHaveBeenCalledTimes(1);
        expect(mockFeedback.showHUD).not.toHaveBeenCalled();
        expect(mockFeedback.report).not.toHaveBeenCalled();
      });

      it('behaves the same when triggered as the alternate action', async () => {
        preferenceValues = { defaultAction: 'paste', showCopyConfirmation: false };
        selectSingle();
        await state.runAlternateAction();
        expectCopied('s-1');
        expect(hideLauncher).toHaveBeenCalledTimes(1);
        expect(mockFeedback.showHUD).not.toHaveBeenCalled();
      });

      it('reports a failed copy even when the checkbox is off', async () => {
        preferenceValues = { defaultAction: 'copy', showCopyConfirmation: false };
        mockClipboard.writeToClipboard.mockRejectedValue(new Error('clipboard busy'));
        selectSingle();
        await state.runDefaultAction();
        expect(mockFeedback.report).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'clipboard/copy-failed', severity: 'error' }),
        );
        expect(mockFeedback.showHUD).not.toHaveBeenCalled();
        expect(hideLauncher).not.toHaveBeenCalled();
      });

      it('copies the full item when the list row has no content loaded', async () => {
        preferenceValues = { defaultAction: 'copy' };
        mockClipboard.getItem.mockResolvedValue(makeItem({ id: 's-1', content: 'full content' }));
        selectSingle({ content: undefined });
        await state.runDefaultAction();
        expect(mockClipboard.writeToClipboard).toHaveBeenCalledWith(
          expect.objectContaining({ id: 's-1', content: 'full content' }),
        );
      });
    });

    describe('a row left over from before the item was stored again', () => {
      function staleRow(preview = 'same text'): ClipboardHistoryItem {
        return { ...makeItem({ id: 'old', preview }), content: undefined };
      }

      function storeAgainAs(replacement: ClipboardHistoryItem) {
        mockClipboard.listInitial.mockResolvedValue({
          favorites: [],
          recent: [{ ...replacement, content: undefined }],
        });
        mockClipboard.getItem.mockImplementation(async (id: string) =>
          id === replacement.id ? replacement : null,
        );
      }

      it.each(['copy', 'paste'])('reloads the list and runs %s on the new row', async (value) => {
        preferenceValues = { defaultAction: value };
        storeAgainAs(makeItem({ id: 'new', preview: 'same text', content: 'same text' }));
        state.recent = [staleRow()];
        state.setSelectedItem(0);
        await state.runDefaultAction();
        if (value === 'copy') expectCopied('new');
        else expectPasted('new');
        expect(state.selectedItemId).toBe('new');
      });

      it('does nothing when no reloaded row matches', async () => {
        preferenceValues = { defaultAction: 'copy' };
        storeAgainAs(makeItem({ id: 'other', preview: 'different', content: 'different' }));
        state.recent = [staleRow()];
        state.setSelectedItem(0);
        await state.runDefaultAction();
        expect(mockClipboard.writeToClipboard).not.toHaveBeenCalled();
        expect(mockFeedback.showHUD).not.toHaveBeenCalled();
      });
    });

    describe('paste as plain text', () => {
      it.each(['paste', 'copy'])('is unaffected when Default Action is %s', async (value) => {
        preferenceValues = { defaultAction: value };
        selectSingle({ type: ClipboardItemType.Html, content: '<b>bold</b>' });
        await state.pasteAsPlainText();
        expect(mockClipboard.pasteItem).toHaveBeenCalledWith(
          expect.objectContaining({ type: ClipboardItemType.Text, content: 'bold' }),
        );
        expect(mockClipboard.writeToClipboard).not.toHaveBeenCalled();
      });
    });

    describe('multi-selection', () => {
      function selectTwo() {
        const a = makeItem({ id: 'm-1', content: 'first' });
        const b = makeItem({ id: 'm-2', content: 'second' });
        state.recent = [a, b];
        state.toggleMultiSelect('m-1');
        state.toggleMultiSelect('m-2');
      }

      it('default paste: the default action merge-pastes the selection', async () => {
        preferenceValues = { defaultAction: 'paste' };
        selectTwo();
        await state.runDefaultAction();
        expect(mockClipboard.pasteMerged).toHaveBeenCalledWith(['m-1', 'm-2']);
        expect(mockClipboard.pasteItem).not.toHaveBeenCalled();
        expect(state.selectedIds).toEqual([]);
      });

      it('default paste: the alternate action copies only the focused item', async () => {
        preferenceValues = { defaultAction: 'paste' };
        selectTwo();
        await state.runAlternateAction();
        expectCopied('m-2');
        expect(mockClipboard.pasteMerged).not.toHaveBeenCalled();
        expect(state.selectedIds).toEqual(['m-1', 'm-2']);
      });

      it('default copy: paste still merge-pastes and copy still copies the focused item', async () => {
        preferenceValues = { defaultAction: 'copy' };
        selectTwo();
        await state.runDefaultAction();
        expectCopied('m-2');
        expect(mockClipboard.pasteMerged).not.toHaveBeenCalled();

        await state.runAlternateAction();
        expect(mockClipboard.pasteMerged).toHaveBeenCalledWith(['m-1', 'm-2']);
        expect(mockClipboard.pasteItem).not.toHaveBeenCalled();
      });

      it('an explicitly given item is pasted on its own (double-click)', async () => {
        preferenceValues = { defaultAction: 'paste' };
        selectTwo();
        await state.runDefaultAction(makeItem({ id: 'm-1', content: 'first' }));
        expectPasted('m-1');
        expect(mockClipboard.pasteMerged).not.toHaveBeenCalled();
      });
    });

    describe('action bindings', () => {
      it('default paste: Paste is primary on Enter and Copy is on Mod+Enter', () => {
        preferenceValues = { defaultAction: 'paste' };
        expect(state.getItemActionBindings().map(({ run: _run, ...rest }) => rest)).toEqual([
          { action: 'paste', shortcut: 'Enter', primary: true },
          { action: 'copy', shortcut: 'Mod+Enter', primary: false },
        ]);
      });

      it('default copy: Copy is primary on Enter and Paste is on Mod+Enter', () => {
        preferenceValues = { defaultAction: 'copy' };
        expect(state.getItemActionBindings().map(({ run: _run, ...rest }) => rest)).toEqual([
          { action: 'copy', shortcut: 'Enter', primary: true },
          { action: 'paste', shortcut: 'Mod+Enter', primary: false },
        ]);
      });

      it('follows a preference change the next time bindings are read', () => {
        preferenceValues = { defaultAction: 'paste' };
        expect(state.getItemActionBindings()[0].action).toBe('paste');
        preferenceValues = { defaultAction: 'copy' };
        expect(state.getItemActionBindings()[0].action).toBe('copy');
      });

      it('the primary binding runs the default action and the other the alternate', async () => {
        preferenceValues = { defaultAction: 'copy' };
        selectSingle();
        const [primary, secondary] = state.getItemActionBindings();
        await primary.run();
        expectCopied('s-1');
        mockClipboard.writeToClipboard.mockClear();
        await secondary.run();
        expect(mockClipboard.pasteItem).toHaveBeenCalledWith(
          expect.objectContaining({ id: 's-1' }),
        );
        expect(mockClipboard.writeToClipboard).not.toHaveBeenCalled();
      });
    });
  });
});

describe('onViewShown', () => {
  const state = clipboardViewState;
  let clipboard: { listInitial: Mock; search: Mock; listSourceApps: Mock };

  beforeEach(() => {
    state.reset();
    state.favorites = [];
    state.recent = [];
    state.searchResults = null;
    state.activeFilter = undefined;
    state.isRenaming = false;
    clipboard = {
      listInitial: vi.fn().mockResolvedValue({ favorites: [], recent: [] }),
      search: vi.fn().mockResolvedValue({ items: [], indexState: 'ready' }),
      listSourceApps: vi.fn().mockResolvedValue([]),
    };
    state.initializeServices({
      preferences: { values: {} },
      getService: (name: string) => (name === 'clipboard' ? clipboard : null),
    } as never);
  });

  it('loads the current history and selects the newest item, below any favorites', async () => {
    const fav = makeItem({ id: 'fav', favorite: true });
    const old = makeItem({ id: 'old' });
    state.favorites = [fav];
    state.recent = [old];
    state.selectedItemId = 'old';
    clipboard.listInitial.mockResolvedValue({
      favorites: [fav],
      recent: [makeItem({ id: 'new' }), old],
    });

    await onViewShown();

    expect(state.recent.map((i) => i.id)).toEqual(['new', 'old']);
    expect(state.selectedItemId).toBe('new');
  });

  it('selects the first favorite when there is nothing else', async () => {
    const fav = makeItem({ id: 'fav', favorite: true });
    clipboard.listInitial.mockResolvedValue({ favorites: [fav], recent: [] });

    await onViewShown();

    expect(state.selectedItemId).toBe('fav');
  });

  it('runs a text search again and selects its first result', async () => {
    state.setSearch('type:text hello');
    state.searchResults = [makeItem({ id: 'stale' })];
    state.selectedItemId = 'stale';
    clipboard.search.mockResolvedValue({
      items: [makeItem({ id: 'hit-1' }), makeItem({ id: 'hit-2' })],
      indexState: 'ready',
    });

    await onViewShown();

    expect(clipboard.search).toHaveBeenCalledWith('hello', 50, state.parsedQuery.sqlFilter);
    expect(clipboard.listInitial).not.toHaveBeenCalled();
    expect(state.searchResults?.map((i) => i.id)).toEqual(['hit-1', 'hit-2']);
    expect(state.selectedItemId).toBe('hit-1');
  });

  it('keeps a filter-only query applied', async () => {
    state.setSearch('date:7d');

    await onViewShown();

    expect(clipboard.search).not.toHaveBeenCalled();
    expect(clipboard.listInitial).toHaveBeenCalledWith(100, state.parsedQuery.sqlFilter);
    expect(state.parsedQuery.sqlFilter).toBeDefined();
  });

  it('skips the newest item when the type filter hides it', async () => {
    state.setTypeFilter('images');
    clipboard.listInitial.mockResolvedValue({
      favorites: [],
      recent: [makeItem({ id: 'text' }), makeItem({ id: 'image', type: ClipboardItemType.Image })],
    });

    await onViewShown();

    expect(state.selectedItemId).toBe('image');
  });

  it('leaves the list alone while an item is being renamed', async () => {
    state.recent = [makeItem({ id: 'old' })];
    state.selectedItemId = 'old';
    state.isRenaming = true;

    await onViewShown();

    expect(clipboard.listInitial).not.toHaveBeenCalled();
    expect(state.selectedItemId).toBe('old');
  });
});

describe('manifest preferences', () => {
  const byName = new Map(manifest.preferences.map((p) => [p.name, p]));

  it('declares Default Action as an optional dropdown defaulting to paste', () => {
    const pref = byName.get('defaultAction');
    expect(pref).toMatchObject({ type: 'dropdown', default: 'paste' });
    expect(pref && 'data' in pref ? pref.data?.map((o) => o.value) : []).toEqual(['paste', 'copy']);
    expect(pref).not.toHaveProperty('required');
  });

  it('declares the copy confirmation as an optional checkbox defaulting to on', () => {
    const pref = byName.get('showCopyConfirmation');
    expect(pref).toMatchObject({ type: 'checkbox', default: true });
    expect(pref).not.toHaveProperty('required');
  });

  it('takes its user-facing strings from the English translation catalog', () => {
    expect(byName.get('defaultAction')).toMatchObject({
      title: en.prefs.default_action,
      description: en.prefs.default_action_desc,
      data: [
        { value: 'paste', title: en.paste_action },
        { value: 'copy', title: en.copy_action },
      ],
    });
    expect(byName.get('showCopyConfirmation')).toMatchObject({
      title: en.prefs.show_copy_confirmation,
      description: en.prefs.show_copy_confirmation_desc,
    });
  });
});

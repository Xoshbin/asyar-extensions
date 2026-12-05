import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipboardItemType, type ClipboardHistoryItem } from 'asyar-sdk/contracts';
import { ClipboardViewStateClass } from './state.svelte';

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

describe('ClipboardViewStateClass', () => {
  let state: ClipboardViewStateClass;
  let mockClipboard: Record<string, ReturnType<typeof vi.fn>>;
  let mockFeedback: Record<string, ReturnType<typeof vi.fn>>;
  let mockOpener: Record<string, ReturnType<typeof vi.fn>>;
  let mockScreen: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    state = new ClipboardViewStateClass();
    mockClipboard = {
      getHistoryPage: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      getHistoryItem: vi.fn().mockResolvedValue(null),
      pasteItem: vi.fn().mockResolvedValue(true),
      writeToClipboard: vi.fn().mockResolvedValue(undefined),
      hideWindow: vi.fn(),
      toggleFavorite: vi.fn().mockResolvedValue(true),
      deleteItem: vi.fn().mockResolvedValue(true),
      stripHtml: vi.fn((s: string) => s.replace(/<[^>]+>/g, '')),
      stripRtf: vi.fn((s: string) => s),
      mergeTextItems: vi.fn().mockResolvedValue({ text: 'a\nb', skippedCount: 0 }),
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

    state.initializeServices({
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
});

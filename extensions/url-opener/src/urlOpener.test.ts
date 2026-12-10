import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  COPY_URL_ACTION_ID,
  OPEN_URL_ACTION_ID,
  URL_ROW_ID,
  UrlOpenerExtension,
  type UrlOpenerDeps,
} from './urlOpener';

function makeDeps() {
  const handlers = new Map<string, (payload?: unknown) => Promise<void> | void>();
  const deps: UrlOpenerDeps = {
    extensionId: 'org.asyar.url-opener',
    log: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as any,
    opener: {
      openUrl: vi.fn(async () => {}),
      openPath: vi.fn(async () => {}),
      reveal: vi.fn(async () => {}),
    },
    clipboard: {
      writeToClipboard: vi.fn(async () => {}),
    } as any,
    feedback: {
      report: vi.fn(async () => {}),
      showHUD: vi.fn(async () => {}),
    } as any,
    actions: {
      registerActionHandler: vi.fn(
        (id: string, fn: (payload?: unknown) => Promise<void> | void) => {
          handlers.set(id, fn);
        },
      ),
    } as any,
  };
  return { deps, handlers };
}

describe('UrlOpenerExtension', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns one top-priority row for a URL', async () => {
    const { deps } = makeDeps();
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();

    const hits = await ext.search('github.com/x');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      id: URL_ROW_ID,
      score: 1.0,
      title: 'Open in Browser',
      subtitle: 'https://github.com/x',
      type: 'result',
      icon: 'icon:globe',
      priority: 'top',
      primaryActionLabel: 'Open',
      actionId: OPEN_URL_ACTION_ID,
      actionPayload: { url: 'https://github.com/x' },
      actions: [
        {
          id: 'url-opener:copy-url',
          label: 'Copy URL',
          description: 'Copy URL to clipboard',
          icon: 'icon:copy',
          shortcut: 'Mod+Shift+C',
          actionId: COPY_URL_ACTION_ID,
          actionPayload: { url: 'https://github.com/x' },
        },
      ],
    });
  });

  it('returns nothing for non-URLs', async () => {
    const { deps } = makeDeps();
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();

    for (const q of ['index.ts', 'safari']) {
      expect(await ext.search(q)).toEqual([]);
    }
  });

  it('returns nothing when deactivated', async () => {
    const { deps } = makeDeps();
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();
    await ext.deactivate();

    expect(await ext.search('github.com')).toEqual([]);
  });

  it('opens URL via opener service when open-url action fires', async () => {
    const { deps, handlers } = makeDeps();
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();

    const openHandler = handlers.get(OPEN_URL_ACTION_ID);
    expect(openHandler).toBeDefined();
    await openHandler!({ url: 'https://a.com' });

    expect(deps.opener.openUrl).toHaveBeenCalledWith('https://a.com');
    expect(deps.feedback.report).not.toHaveBeenCalled();
  });

  it('reports a failed open via feedback.report', async () => {
    const { deps, handlers } = makeDeps();
    vi.mocked(deps.opener.openUrl).mockRejectedValueOnce(new Error('boom'));
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();

    await handlers.get(OPEN_URL_ACTION_ID)!({ url: 'https://a.com' });

    expect(deps.feedback.report).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: 'Failed to open https://a.com' },
      }),
    );
  });

  it('copies URL to clipboard and shows HUD when copy-url action fires', async () => {
    const { deps, handlers } = makeDeps();
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();

    const copyHandler = handlers.get(COPY_URL_ACTION_ID);
    expect(copyHandler).toBeDefined();
    await copyHandler!({ url: 'https://a.com' });

    expect(deps.clipboard.writeToClipboard).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'text',
        content: 'https://a.com',
      }),
    );
    expect(deps.feedback.showHUD).toHaveBeenCalledWith('Copied URL');
  });

  it('ignores a malformed payload', async () => {
    const { deps, handlers } = makeDeps();
    const ext = new UrlOpenerExtension(deps);
    await ext.activate();

    await handlers.get(OPEN_URL_ACTION_ID)!({ url: 42 });
    await handlers.get(COPY_URL_ACTION_ID)!({ url: 42 });

    expect(deps.opener.openUrl).not.toHaveBeenCalled();
    expect(deps.clipboard.writeToClipboard).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSubscribeCapture, mockUnsubscribeCapture } = vi.hoisted(() => {
  vi.stubGlobal('self', {
    addEventListener: vi.fn(),
    postMessage: vi.fn(),
  });
  return {
    mockSubscribeCapture: vi.fn().mockResolvedValue(undefined),
    mockUnsubscribeCapture: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('asyar-sdk/worker', () => ({
  ExtensionContext: class {
    setExtensionId = vi.fn();
    getService = vi.fn((name: string) => {
      if (name === 'clipboard') {
        return {
          subscribeCapture: mockSubscribeCapture,
          unsubscribeCapture: mockUnsubscribeCapture,
        };
      }
      return {
        info: vi.fn(),
        error: vi.fn(),
      };
    });
  },
}));

import { executeCommand, search } from './worker';

describe('clipboard-history worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns default view result when query is empty', async () => {
    const results = await search('');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: 'clipboard-history-open',
      title: 'Clipboard History',
      type: 'view',
    });
  });

  it('returns empty array when query is non-empty', async () => {
    expect(await search('something')).toEqual([]);
  });

  it('executeCommand returns DefaultView for show-clipboard and throws for unknown command', async () => {
    expect(await executeCommand('show-clipboard')).toEqual({
      type: 'view',
      viewPath: 'org.asyar.clipboard-history/DefaultView',
    });
    await expect(executeCommand('unknown')).rejects.toThrow('Unknown command: unknown');
  });
});

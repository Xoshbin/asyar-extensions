import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.stubGlobal('self', {
  __ASYAR_ROLE__: 'worker',
});

const mockLog = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

const mockRegisterManifest = vi.fn();
const mockRegisterExtensionImplementation = vi.fn();

vi.mock('asyar-sdk/worker', () => ({
  ExtensionContext: class {
    setExtensionId = vi.fn();
    getService = vi.fn((name: string) => {
      if (name === 'log') return mockLog;
      return null;
    });
  },
  extensionBridge: {
    registerManifest: mockRegisterManifest,
    registerExtensionImplementation: mockRegisterExtensionImplementation,
  },
}));

describe('UsageStatsWorkerExtension', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers manifest and returns the DefaultView on open-usage-stats', async () => {
    await import('./worker');

    expect(mockRegisterManifest).toHaveBeenCalledTimes(1);
    expect(mockRegisterExtensionImplementation).toHaveBeenCalledTimes(1);

    const [extId, impl] = mockRegisterExtensionImplementation.mock.calls[0];
    expect(extId).toBe('org.asyar.usage-stats');

    const result = await impl.executeCommand('open-usage-stats');
    expect(result).toEqual({
      type: 'view',
      viewPath: 'org.asyar.usage-stats/DefaultView',
    });

    await expect(impl.executeCommand('unknown')).rejects.toThrow('Unknown command: unknown');
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRegisterManifest = vi.fn();
const mockRegisterImpl = vi.fn();
const mockLogInfo = vi.fn();

vi.mock('asyar-sdk/worker', () => {
  class MockWorkerExtensionContext {
    setExtensionId = vi.fn();
    getService = vi.fn((ns: string) => {
      if (ns === 'log') return { info: mockLogInfo };
      return {};
    });
  }
  return {
    ExtensionContext: MockWorkerExtensionContext,
    extensionBridge: {
      registerManifest: mockRegisterManifest,
      registerExtensionImplementation: mockRegisterImpl,
    },
  };
});

describe('org.asyar.scripts worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers manifest and opens ScriptLibraryView on script-library command', async () => {
    await import('./worker');

    expect(mockRegisterManifest).toHaveBeenCalledTimes(1);
    expect(mockRegisterImpl).toHaveBeenCalledWith('org.asyar.scripts', expect.any(Object));

    const impl = mockRegisterImpl.mock.calls[0][1] as {
      executeCommand: (id: string) => Promise<unknown>;
      search: (q: string) => Promise<unknown[]>;
    };
    const res = await impl.executeCommand('script-library');
    expect(res).toEqual({
      type: 'view',
      viewPath: 'org.asyar.scripts/ScriptLibraryView',
    });
    expect(await impl.search('deploy')).toEqual([]);
  });
});

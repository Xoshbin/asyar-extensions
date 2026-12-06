import { describe, it, expect, vi, beforeEach } from 'vitest';

const { registerManifest, registerExtensionImplementation, logInfo } = vi.hoisted(() => ({
  registerManifest: vi.fn(),
  registerExtensionImplementation: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock('asyar-sdk/worker', () => ({
  ExtensionContext: class {
    setExtensionId = vi.fn();
    getService = vi.fn(() => ({ info: logInfo }));
  },
  extensionBridge: {
    registerManifest,
    registerExtensionImplementation,
  },
}));

import './worker';

describe('org.asyar.snippets worker', () => {
  it('registers manifest and implementation and handles open-snippets command', async () => {
    expect(registerManifest).toHaveBeenCalledTimes(1);
    expect(registerExtensionImplementation).toHaveBeenCalledTimes(1);
    const [extId, impl] = registerExtensionImplementation.mock.calls[0];
    expect(extId).toBe('org.asyar.snippets');

    expect(await impl.search('anything')).toEqual([]);
    expect(await impl.executeCommand('open-snippets')).toEqual({
      type: 'view',
      viewPath: 'org.asyar.snippets/DefaultView',
    });
    await expect(impl.executeCommand('unknown')).rejects.toThrow('Unknown command: unknown');
  });
});

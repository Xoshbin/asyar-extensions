import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Extension, IScreenService } from 'asyar-sdk/contracts';

const {
  mockCaptureText,
  mockSetExtensionId,
  mockGetService,
  mockRegisterManifest,
  mockRegisterExtensionImplementation,
  getRegisteredExt,
} = vi.hoisted(() => {
  const mockCaptureText = vi.fn<() => Promise<string | null>>();
  const mockSetExtensionId = vi.fn();
  const mockGetService = vi.fn((name: string) => {
    if (name === 'screen') {
      return { captureText: mockCaptureText } as unknown as IScreenService;
    }
    return undefined;
  });
  const mockRegisterManifest = vi.fn();
  let registeredExt: Extension | undefined;
  const mockRegisterExtensionImplementation = vi.fn((_id: string, ext: Extension) => {
    registeredExt = ext;
  });
  return {
    mockCaptureText,
    mockSetExtensionId,
    mockGetService,
    mockRegisterManifest,
    mockRegisterExtensionImplementation,
    getRegisteredExt: () => registeredExt,
  };
});

vi.mock('asyar-sdk/worker', () => ({
  ExtensionContext: vi.fn(() => ({
    setExtensionId: mockSetExtensionId,
    getService: mockGetService,
  })),
  extensionBridge: {
    registerManifest: mockRegisterManifest,
    registerExtensionImplementation: mockRegisterExtensionImplementation,
  },
}));

import './worker';
import manifest from '../manifest.json';

describe('org.asyar.screen-ocr worker', () => {
  beforeEach(() => {
    mockCaptureText.mockReset();
  });

  it('registers manifest and extension implementation on startup', () => {
    expect(mockSetExtensionId).toHaveBeenCalledWith(manifest.id);
    expect(mockGetService).toHaveBeenCalledWith('screen');
    expect(mockRegisterManifest).toHaveBeenCalledWith(manifest);
    expect(mockRegisterExtensionImplementation).toHaveBeenCalledWith(
      'org.asyar.screen-ocr',
      expect.any(Object),
    );
  });

  it('handles capture-text command and invokes screen.captureText()', async () => {
    mockCaptureText.mockResolvedValueOnce('Captured Text');

    const result = await getRegisteredExt()!.executeCommand!('capture-text');

    expect(mockCaptureText).toHaveBeenCalledTimes(1);
    expect(result).toBe('Captured Text');
  });

  it('returns null when user cancels capture-text', async () => {
    mockCaptureText.mockResolvedValueOnce(null);

    const result = await getRegisteredExt()!.executeCommand!('capture-text');

    expect(mockCaptureText).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it('returns undefined for unknown commands', async () => {
    const result = await getRegisteredExt()!.executeCommand!('unknown-command');

    expect(mockCaptureText).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  it('supports idempotent activate and deactivate lifecycle calls', async () => {
    await expect(getRegisteredExt()!.activate!()).resolves.toBeUndefined();
    await expect(getRegisteredExt()!.deactivate!()).resolves.toBeUndefined();
  });
});

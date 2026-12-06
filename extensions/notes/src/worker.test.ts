import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockNotesService = {
  create: vi.fn().mockResolvedValue({ id: 'n1', title: 'T' }),
  get: vi.fn().mockResolvedValue(null),
  append: vi.fn().mockResolvedValue({ id: 'n1', title: 'T' }),
  stickyNew: vi.fn().mockResolvedValue('s1'),
};

const mockFeedbackService = {
  report: vi.fn().mockResolvedValue(undefined),
};

const mockLogService = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

let registeredImpl: { executeCommand: (id: string, args?: unknown) => Promise<unknown> } | null =
  null;

vi.mock('asyar-sdk/worker', () => ({
  ExtensionContext: class {
    setExtensionId() {}
    getService(name: string) {
      if (name === 'notes') return mockNotesService;
      if (name === 'feedback') return mockFeedbackService;
      if (name === 'log') return mockLogService;
      throw new Error(`Unexpected service: ${name}`);
    }
  },
  extensionBridge: {
    registerManifest: vi.fn(),
    registerExtensionImplementation: (_id: string, impl: typeof registeredImpl) => {
      registeredImpl = impl;
    },
  },
}));

describe('org.asyar.notes worker', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    if (!registeredImpl) {
      await import('./worker');
    }
  });

  it('open-notes returns DefaultView path', async () => {
    const res = await registeredImpl!.executeCommand('open-notes');
    expect(res).toEqual({ type: 'view', viewPath: 'org.asyar.notes/DefaultView' });
  });

  it('quick-note splits first line as title and remaining as body', async () => {
    const res = await registeredImpl!.executeCommand('quick-note', {
      arguments: { text: 'Shopping\nmilk\neggs' },
    });
    expect(mockNotesService.create).toHaveBeenCalledWith('Shopping', 'milk\neggs');
    expect(mockFeedbackService.report).toHaveBeenCalledWith({
      kind: 'manual',
      severity: 'success',
      retryable: false,
      context: { message: 'Note saved' },
    });
    expect(res).toEqual({ type: 'no-view' });
  });

  it('new-sticky calls notes.stickyNew', async () => {
    const res = await registeredImpl!.executeCommand('new-sticky');
    expect(mockNotesService.stickyNew).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ type: 'no-view' });
  });

  it('append-today creates today note when none exists, appends when it does', async () => {
    mockNotesService.get.mockResolvedValueOnce(null);
    await registeredImpl!.executeCommand('append-today', {
      arguments: { text: 'first line' },
    });
    expect(mockNotesService.create).toHaveBeenCalledTimes(1);

    mockNotesService.get.mockResolvedValueOnce({ id: 'today-1', title: '2026-12-06' });
    await registeredImpl!.executeCommand('append-today', {
      arguments: { text: 'second line' },
    });
    expect(mockNotesService.append).toHaveBeenCalledWith('today-1', 'second line');
    expect(mockFeedbackService.report).toHaveBeenCalledWith({
      kind: 'manual',
      severity: 'success',
      retryable: false,
      context: { message: 'Added to today' },
    });
  });
});

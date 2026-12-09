import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RaycastImportState } from './raycastImportState.svelte';
import type { IRaycastImportService, RaycastImportBundle } from 'asyar-sdk/contracts';

const BUNDLE: RaycastImportBundle = {
  source: 'rayconfigX',
  snippets: [{ name: 'S', expansion: 'x', pinned: false }],
  portals: [],
  shortcuts: [],
  aliases: [],
  skipped: { hotkeys: 2, aliases: 1 },
};

describe('RaycastImportState', () => {
  let service: {
    pickExportFile: ReturnType<typeof vi.fn>;
    parse: ReturnType<typeof vi.fn>;
    apply: ReturnType<typeof vi.fn>;
  };
  let state: RaycastImportState;

  beforeEach(() => {
    vi.clearAllMocks();
    service = {
      pickExportFile: vi.fn(),
      parse: vi.fn(),
      apply: vi.fn(),
    };
    state = new RaycastImportState(() => service as unknown as IRaycastImportService);
  });

  it('starts in the pick phase', () => {
    expect(state.phase).toBe('pick');
  });

  it('moves to preview when the file parses without a password', async () => {
    service.parse.mockResolvedValue({ status: 'ok', bundle: BUNDLE });

    await state.chooseFile('/tmp/export.rayconfig');

    expect(service.parse).toHaveBeenCalledWith('/tmp/export.rayconfig', undefined);
    expect(state.phase).toBe('preview');
    expect(state.bundle).toEqual(BUNDLE);
  });

  it('picks a file via pickExportFile and parses it when selected', async () => {
    service.pickExportFile.mockResolvedValue('/tmp/picked.rayconfig');
    service.parse.mockResolvedValue({ status: 'ok', bundle: BUNDLE });

    await state.pickAndChooseFile();

    expect(service.pickExportFile).toHaveBeenCalledTimes(1);
    expect(state.filePath).toBe('/tmp/picked.rayconfig');
    expect(state.phase).toBe('preview');
  });

  it('stays in pick when file picker is canceled', async () => {
    service.pickExportFile.mockResolvedValue(null);

    await state.pickAndChooseFile();

    expect(service.parse).not.toHaveBeenCalled();
    expect(state.phase).toBe('pick');
  });

  it('asks for a password when the file is encrypted', async () => {
    service.parse.mockResolvedValue({ status: 'passwordRequired' });

    await state.chooseFile('/tmp/export.rayconfig');

    expect(state.phase).toBe('password');
    expect(state.passwordError).toBe(false);
  });

  it('flags a wrong password and stays in the password phase', async () => {
    service.parse.mockResolvedValue({ status: 'passwordRequired' });
    await state.chooseFile('/tmp/export.rayconfig');

    service.parse.mockResolvedValue({ status: 'wrongPassword' });
    state.password = 'bad';
    await state.submitPassword();

    expect(service.parse).toHaveBeenLastCalledWith('/tmp/export.rayconfig', 'bad');
    expect(state.phase).toBe('password');
    expect(state.passwordError).toBe(true);
  });

  it('returns to pick and records parseError when parsing fails outright', async () => {
    service.parse.mockRejectedValue(new Error('parse failed'));

    await state.chooseFile('/tmp/garbage.bin');

    expect(state.phase).toBe('pick');
    expect(state.bundle).toBeNull();
    expect(state.parseError).toBe('parse failed');
  });

  it('clears parseError when choosing a new file or resetting', async () => {
    service.parse.mockRejectedValueOnce(new Error('parse failed'));
    await state.chooseFile('/tmp/garbage.bin');
    expect(state.parseError).toBe('parse failed');

    service.parse.mockResolvedValueOnce({ status: 'ok', bundle: BUNDLE });
    await state.chooseFile('/tmp/export.rayconfig');
    expect(state.parseError).toBeNull();

    service.parse.mockRejectedValueOnce(new Error('parse failed again'));
    await state.chooseFile('/tmp/garbage2.bin');
    expect(state.parseError).toBe('parse failed again');

    state.reset();
    expect(state.parseError).toBeNull();
  });

  it('imports the selected categories with plain objects and reports a summary', async () => {
    service.parse.mockResolvedValue({ status: 'ok', bundle: BUNDLE });
    const summary = {
      snippets: { added: 1, skipped: 0 },
      portals: { added: 0, skipped: 0 },
      shortcuts: { added: 0, skipped: 0 },
      aliases: { added: 0, skipped: 0 },
    };
    service.apply.mockResolvedValue(summary);

    await state.chooseFile('/tmp/export.rayconfig');
    state.selection.portals = false;
    await state.runImport();

    expect(service.apply).toHaveBeenCalledWith(BUNDLE, {
      snippets: true,
      portals: false,
      shortcuts: true,
      aliases: true,
    });
    const [passedBundle, passedSelection] = service.apply.mock.calls[0];
    expect(() => structuredClone(passedBundle)).not.toThrow();
    expect(() => structuredClone(passedSelection)).not.toThrow();
    expect(state.phase).toBe('done');
    expect(state.summary).toEqual(summary);
  });

  it('reset returns everything to the initial state', async () => {
    service.parse.mockResolvedValue({ status: 'ok', bundle: BUNDLE });
    await state.chooseFile('/tmp/export.rayconfig');

    state.reset();

    expect(state.phase).toBe('pick');
    expect(state.bundle).toBeNull();
    expect(state.filePath).toBeNull();
    expect(state.password).toBe('');
    expect(state.summary).toBeNull();
    expect(state.errorMessage).toBeNull();
  });

  it('moves to the error phase instead of hanging when apply throws', async () => {
    service.parse.mockResolvedValue({ status: 'ok', bundle: BUNDLE });
    service.apply.mockRejectedValue(new Error('registerItemShortcut failed'));

    await state.chooseFile('/tmp/export.rayconfig');
    await state.runImport();

    expect(state.phase).toBe('error');
    expect(state.errorMessage).toBe('Error: registerItemShortcut failed');
    expect(state.summary).toBeNull();
  });

  it('backToPreview clears the error and returns to the preview phase', async () => {
    service.parse.mockResolvedValue({ status: 'ok', bundle: BUNDLE });
    service.apply.mockRejectedValue(new Error('boom'));
    await state.chooseFile('/tmp/export.rayconfig');
    await state.runImport();

    state.backToPreview();

    expect(state.phase).toBe('preview');
    expect(state.errorMessage).toBeNull();
    expect(state.bundle).toEqual(BUNDLE);
  });
});

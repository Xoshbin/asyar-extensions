import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type {
  DynamicCommandRegistration,
  Extension,
  ExtensionContext,
  ICommandService,
  IFeedbackService,
  IStorageService,
  IWindowManagementService,
  WindowBounds,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import { matchWindowForSlot, pctToBounds } from './lib/geometry';
import { loadLayouts } from './lib/storage';
import type { WindowLayout } from './lib/types';

const COMMAND_PREFIX = 'layout_';
const PREVIOUS_BOUNDS_KEY = 'window_layouts_previous_bounds';

const PRESET_AND_DISPLAY_COMMANDS = new Set([
  'left-half',
  'right-half',
  'top-half',
  'bottom-half',
  'top-left-quarter',
  'top-right-quarter',
  'bottom-left-quarter',
  'bottom-right-quarter',
  'left-third',
  'center-third',
  'right-third',
  'left-two-thirds',
  'right-two-thirds',
  'first-fourth',
  'second-fourth',
  'third-fourth',
  'last-fourth',
  'center',
  'almost-maximize',
  'maximize',
  'previous-display',
  'next-display',
]);

const ctx = new WorkerExtensionContext();
ctx.setExtensionId(manifest.id);

const storage = ctx.getService<IStorageService>('storage');
const windowService = ctx.getService<IWindowManagementService>('window');
const commands = ctx.getService<ICommandService>('commands');
const feedback = ctx.getService<IFeedbackService>('feedback');

function formatPresetLabel(presetId: string): string {
  return presetId
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

async function applyPresetCommand(presetId: string): Promise<void> {
  try {
    try {
      const current = await windowService.getWindowBounds();
      await storage.set(PREVIOUS_BOUNDS_KEY, JSON.stringify(current));
    } catch {
      // Best-effort save of previous bounds
    }
    await windowService.applyPreset(presetId);
    await feedback.showHUD(formatPresetLabel(presetId));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await feedback.showHUD(`Failed to apply layout: ${msg}`, { severity: 'error' });
  }
}

async function restorePreviousBounds(): Promise<void> {
  try {
    const raw = await storage.get(PREVIOUS_BOUNDS_KEY);
    if (!raw) {
      await feedback.showHUD('Nothing to restore', { severity: 'warning' });
      return;
    }
    const prev = (typeof raw === 'string' ? JSON.parse(raw) : raw) as WindowBounds;
    await windowService.setWindowBounds(prev);
    await feedback.showHUD('Restored');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await feedback.showHUD(`Failed to restore window: ${msg}`, { severity: 'error' });
  }
}

async function syncDynamicCommands(): Promise<void> {
  try {
    const layouts = await loadLayouts(storage);
    const regs: DynamicCommandRegistration[] = layouts.map((layout) => ({
      id: `${COMMAND_PREFIX}${layout.id}`,
      name: layout.name,
      description: `Apply layout (${layout.slots.length} window${layout.slots.length === 1 ? '' : 's'})`,
      icon: 'assets/icon.png',
    }));
    await commands.replaceDynamicCommands(regs);
  } catch (err) {
    console.warn('[window-layouts] Failed to sync dynamic commands:', err);
  }
}

async function applyLayout(layout: WindowLayout): Promise<void> {
  const [monitors, openWindows] = await Promise.all([
    windowService.getMonitors(),
    windowService.listWindows(),
  ]);

  if (monitors.length === 0) {
    await feedback.showHUD('No monitors detected', { severity: 'warning' });
    return;
  }

  const usedWindowIds = new Set<string>();
  let appliedCount = 0;

  for (const slot of layout.slots) {
    const targetWin = matchWindowForSlot(slot, openWindows, usedWindowIds);
    if (!targetWin) {
      // Follow Raycast Pro: skip apps that are not currently open.
      continue;
    }
    usedWindowIds.add(targetWin.id);

    const monitor = monitors[slot.monitorIndex] ?? monitors[0];
    const bounds = pctToBounds(slot, monitor);
    await windowService.setWindowBounds(bounds, targetWin.id);
    appliedCount++;
  }

  if (appliedCount === 0) {
    await feedback.showHUD(`"${layout.name}": no matching open windows`, { severity: 'warning' });
  } else {
    await feedback.showHUD(
      `Applied "${layout.name}" (${appliedCount} window${appliedCount === 1 ? '' : 's'})`,
    );
  }
}

ctx.onRequest<void, void>('layouts-updated', async () => {
  await syncDynamicCommands();
});

ctx.onRequest<{ layoutId: string }, void>('apply-layout', async (payload) => {
  const layouts = await loadLayouts(storage);
  const layout = layouts.find((l) => l.id === payload.layoutId);
  if (layout) {
    await applyLayout(layout);
  }
});

void syncDynamicCommands();

class WindowLayoutsExtension implements Extension {
  async initialize(_c: ExtensionContext): Promise<void> {}
  async activate(): Promise<void> {
    await syncDynamicCommands();
  }
  async deactivate(): Promise<void> {}

  async executeCommand(commandId: string): Promise<unknown> {
    if (commandId === 'restore') {
      await restorePreviousBounds();
      return { type: 'no-view' };
    }

    if (PRESET_AND_DISPLAY_COMMANDS.has(commandId)) {
      await applyPresetCommand(commandId);
      return { type: 'no-view' };
    }

    if (commandId.startsWith(COMMAND_PREFIX)) {
      const layoutId = commandId.slice(COMMAND_PREFIX.length);
      const layouts = await loadLayouts(storage);
      const layout = layouts.find((l) => l.id === layoutId);
      if (layout) {
        await applyLayout(layout);
      } else {
        await feedback.showHUD('Layout not found', { severity: 'warning' });
      }
      return { type: 'no-view' };
    }
    return undefined;
  }
}

const ext = new WindowLayoutsExtension();
extensionBridge.registerManifest(
  manifest as unknown as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(manifest.id, ext);

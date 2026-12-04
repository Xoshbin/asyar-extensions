import type { AppWindowInfo, WindowBounds } from 'asyar-sdk/contracts';
import { SLOT_COLORS, type WindowSlot } from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Converts a percentage-based slot (0–100) into logical pixel bounds for a target monitor.
 */
export function pctToBounds(slot: WindowSlot, monitor: WindowBounds): WindowBounds {
  const xPct = clamp(slot.xPct, 0, 99);
  const yPct = clamp(slot.yPct, 0, 99);
  const widthPct = clamp(slot.widthPct, 1, 100 - xPct);
  const heightPct = clamp(slot.heightPct, 1, 100 - yPct);

  return {
    x: Math.round(monitor.x + (monitor.width * xPct) / 100),
    y: Math.round(monitor.y + (monitor.height * yPct) / 100),
    width: Math.max(1, Math.round((monitor.width * widthPct) / 100)),
    height: Math.max(1, Math.round((monitor.height * heightPct) / 100)),
  };
}

/**
 * Converts logical pixel bounds into rounded percentage coordinates relative to a monitor.
 */
export function boundsToPct(
  bounds: WindowBounds,
  monitor: WindowBounds,
): Pick<WindowSlot, 'xPct' | 'yPct' | 'widthPct' | 'heightPct'> {
  if (monitor.width <= 0 || monitor.height <= 0) {
    return { xPct: 0, yPct: 0, widthPct: 50, heightPct: 100 };
  }

  const xPct = clamp(Math.round(((bounds.x - monitor.x) / monitor.width) * 100), 0, 99);
  const yPct = clamp(Math.round(((bounds.y - monitor.y) / monitor.height) * 100), 0, 99);
  const widthPct = clamp(Math.round((bounds.width / monitor.width) * 100), 1, 100 - xPct);
  const heightPct = clamp(Math.round((bounds.height / monitor.height) * 100), 1, 100 - yPct);

  return { xPct, yPct, widthPct, heightPct };
}

/**
 * Finds the monitor index with the largest intersection area for the given window bounds.
 */
export function findMonitorIndexForBounds(bounds: WindowBounds, monitors: WindowBounds[]): number {
  if (monitors.length === 0) return 0;

  let bestIndex = 0;
  let bestArea = -1;

  for (let i = 0; i < monitors.length; i++) {
    const m = monitors[i];
    const xOverlap = Math.max(
      0,
      Math.min(bounds.x + bounds.width, m.x + m.width) - Math.max(bounds.x, m.x),
    );
    const yOverlap = Math.max(
      0,
      Math.min(bounds.y + bounds.height, m.y + m.height) - Math.max(bounds.y, m.y),
    );
    const area = xOverlap * yOverlap;
    if (area > bestArea) {
      bestArea = area;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/**
 * Matches an open window for a layout slot, preferring bundle ID and skipping already-used windows.
 */
export function matchWindowForSlot(
  slot: WindowSlot,
  windows: AppWindowInfo[],
  usedWindowIds: Set<string>,
): AppWindowInfo | undefined {
  const targetBundle = slot.appBundleId?.trim().toLowerCase();
  const targetName = slot.appName.trim().toLowerCase();
  if (!targetBundle && !targetName) return undefined;

  if (targetBundle) {
    const byBundle = windows.find(
      (w) => !usedWindowIds.has(w.id) && w.appBundleId?.trim().toLowerCase() === targetBundle,
    );
    if (byBundle) return byBundle;
  }

  if (targetName) {
    return windows.find(
      (w) => !usedWindowIds.has(w.id) && w.appName.trim().toLowerCase() === targetName,
    );
  }

  return undefined;
}

export interface LayoutTemplate {
  id: string;
  label: string;
  rects: Array<{ xPct: number; yPct: number; widthPct: number; heightPct: number }>;
}

export const PRESET_TEMPLATES: LayoutTemplate[] = [
  {
    id: 'split-50-50',
    label: '50 / 50',
    rects: [
      { xPct: 0, yPct: 0, widthPct: 50, heightPct: 100 },
      { xPct: 50, yPct: 0, widthPct: 50, heightPct: 100 },
    ],
  },
  {
    id: 'coding-65-35',
    label: '65 / 35',
    rects: [
      { xPct: 0, yPct: 0, widthPct: 65, heightPct: 100 },
      { xPct: 65, yPct: 0, widthPct: 35, heightPct: 100 },
    ],
  },
  {
    id: 'main-plus-two',
    label: 'Main + 2',
    rects: [
      { xPct: 0, yPct: 0, widthPct: 60, heightPct: 100 },
      { xPct: 60, yPct: 0, widthPct: 40, heightPct: 50 },
      { xPct: 60, yPct: 50, widthPct: 40, heightPct: 50 },
    ],
  },
  {
    id: 'three-columns',
    label: '3 Columns',
    rects: [
      { xPct: 0, yPct: 0, widthPct: 33, heightPct: 100 },
      { xPct: 33, yPct: 0, widthPct: 34, heightPct: 100 },
      { xPct: 67, yPct: 0, widthPct: 33, heightPct: 100 },
    ],
  },
];

export function createSlotsFromTemplate(
  template: LayoutTemplate,
  monitorIndex: number,
): WindowSlot[] {
  return template.rects.map((rect, idx) => ({
    id: `slot-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    appName: '',
    appBundleId: null,
    monitorIndex,
    ...rect,
    color: SLOT_COLORS[idx % SLOT_COLORS.length],
  }));
}

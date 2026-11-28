import { describe, it, expect } from 'vitest';
import type { AppWindowInfo, WindowBounds } from 'asyar-sdk/contracts';
import {
  boundsToPct,
  findMonitorIndexForBounds,
  matchWindowForSlot,
  pctToBounds,
  PRESET_TEMPLATES,
  createSlotsFromTemplate,
} from './geometry';
import type { WindowSlot } from './types';

describe('window-layouts geometry', () => {
  const monitorA: WindowBounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const monitorB: WindowBounds = { x: 1920, y: 0, width: 2560, height: 1440 };

  it('converts percentage slot to pixel bounds on primary monitor', () => {
    const slot: WindowSlot = {
      id: '1',
      appName: 'Code',
      monitorIndex: 0,
      xPct: 0,
      yPct: 0,
      widthPct: 65,
      heightPct: 100,
      color: '#3b82f6',
    };

    expect(pctToBounds(slot, monitorA)).toEqual({
      x: 0,
      y: 0,
      width: 1248,
      height: 1080,
    });
  });

  it('converts percentage slot to pixel bounds on offset secondary monitor', () => {
    const slot: WindowSlot = {
      id: '2',
      appName: 'Terminal',
      monitorIndex: 1,
      xPct: 50,
      yPct: 0,
      widthPct: 50,
      heightPct: 50,
      color: '#10b981',
    };

    expect(pctToBounds(slot, monitorB)).toEqual({
      x: 3200,
      y: 0,
      width: 1280,
      height: 720,
    });
  });

  it('converts pixel bounds back to percentages relative to monitor', () => {
    const pct = boundsToPct({ x: 1920, y: 720, width: 1280, height: 720 }, monitorB);
    expect(pct).toEqual({
      xPct: 0,
      yPct: 50,
      widthPct: 50,
      heightPct: 50,
    });
  });

  it('picks the monitor with largest overlap for window bounds', () => {
    const idx = findMonitorIndexForBounds(
      { x: 2000, y: 100, width: 1000, height: 800 },
      [monitorA, monitorB],
    );
    expect(idx).toBe(1);
  });

  it('matches open windows by bundleId first, then appName, skipping used windows', () => {
    const windows: AppWindowInfo[] = [
      {
        id: 'macos:1:10',
        pid: 1,
        appName: 'Google Chrome',
        appBundleId: 'com.google.Chrome',
        title: 'Docs',
        isMinimized: false,
        isFocused: false,
      },
      {
        id: 'macos:1:11',
        pid: 1,
        appName: 'Google Chrome',
        appBundleId: 'com.google.Chrome',
        title: 'GitHub',
        isMinimized: false,
        isFocused: true,
      },
    ];

    const slot1: WindowSlot = {
      id: 's1',
      appName: 'Google Chrome',
      appBundleId: 'com.google.Chrome',
      monitorIndex: 0,
      xPct: 0,
      yPct: 0,
      widthPct: 50,
      heightPct: 100,
      color: '#3b82f6',
    };

    const used = new Set<string>();
    const first = matchWindowForSlot(slot1, windows, used);
    expect(first?.id).toBe('macos:1:10');
    used.add(first!.id);

    const second = matchWindowForSlot(slot1, windows, used);
    expect(second?.id).toBe('macos:1:11');
  });

  it('skips closed apps cleanly', () => {
    const slot: WindowSlot = {
      id: 's1',
      appName: 'Spotify',
      appBundleId: 'com.spotify.client',
      monitorIndex: 0,
      xPct: 0,
      yPct: 0,
      widthPct: 50,
      heightPct: 100,
      color: '#10b981',
    };

    expect(matchWindowForSlot(slot, [], new Set())).toBeUndefined();
  });

  it('creates slots from preset templates', () => {
    const slots = createSlotsFromTemplate(PRESET_TEMPLATES[2], 1);
    expect(slots).toHaveLength(3);
    expect(slots[0].monitorIndex).toBe(1);
  });
});

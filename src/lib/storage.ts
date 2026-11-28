import type { IStorageService } from 'asyar-sdk/contracts';
import type { WindowLayout } from './types';

export const LAYOUTS_STORAGE_KEY = 'window_layouts_v1';

export async function loadLayouts(storage: IStorageService): Promise<WindowLayout[]> {
  try {
    const raw = await storage.get(LAYOUTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveLayouts(
  storage: IStorageService,
  layouts: WindowLayout[],
): Promise<void> {
  await storage.set(LAYOUTS_STORAGE_KEY, JSON.stringify(layouts));
}

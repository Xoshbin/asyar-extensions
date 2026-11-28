export interface WindowSlot {
  id: string;
  appName: string;
  appBundleId?: string | null;
  monitorIndex: number;
  /** Left offset as percentage of monitor width (0–100). */
  xPct: number;
  /** Top offset as percentage of monitor height (0–100). */
  yPct: number;
  /** Width as percentage of monitor width (1–100). */
  widthPct: number;
  /** Height as percentage of monitor height (1–100). */
  heightPct: number;
  color: string;
}

export interface WindowLayout {
  id: string;
  name: string;
  slots: WindowSlot[];
  updatedAt: number;
}

export const SLOT_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
];

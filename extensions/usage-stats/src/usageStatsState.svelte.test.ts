import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IUsageService } from 'asyar-sdk/contracts';
import { setUsageService, usageStatsState } from './usageStatsState.svelte';

describe('usageStatsState', () => {
  const mockGetStats = vi.fn().mockResolvedValue({
    activeDays: 3,
    totalLaunches: 52,
    top: [
      { id: 'org.asyar.calculator', label: 'Calculator', count: 40 },
      { id: 'b', label: null, count: 12 },
    ],
  });
  const mockSendNow = vi.fn().mockResolvedValue(4);

  const mockService: IUsageService = {
    getStats: mockGetStats,
    sendNow: mockSendNow,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    usageStatsState.reset();
    setUsageService(mockService);
  });

  it('loads stats from the host usage service', async () => {
    await usageStatsState.load();

    expect(mockGetStats).toHaveBeenCalledTimes(1);
    expect(usageStatsState.stats?.totalLaunches).toBe(52);
    expect(usageStatsState.stats?.activeDays).toBe(3);
    expect(usageStatsState.stats?.top[0].id).toBe('org.asyar.calculator');
    expect(usageStatsState.stats?.top[0].label).toBe('Calculator');
  });

  it('sends usage now and refreshes stats afterward', async () => {
    const sent = await usageStatsState.sendNow();

    expect(sent).toBe(4);
    expect(mockSendNow).toHaveBeenCalledTimes(1);
    expect(mockGetStats).toHaveBeenCalledTimes(1);
  });

  it('does not refresh stats when the user declines the send', async () => {
    mockSendNow.mockResolvedValueOnce(null);
    const sent = await usageStatsState.sendNow();

    expect(sent).toBeNull();
    expect(mockGetStats).not.toHaveBeenCalled();
  });

  it('resets stats to null', async () => {
    await usageStatsState.load();
    expect(usageStatsState.stats).not.toBeNull();

    usageStatsState.reset();
    expect(usageStatsState.stats).toBeNull();
  });
});

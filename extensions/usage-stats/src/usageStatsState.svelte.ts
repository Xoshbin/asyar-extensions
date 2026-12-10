import type { IUsageService, UsageStats } from 'asyar-sdk/contracts';

let usageService: IUsageService | null = null;

export function setUsageService(service: IUsageService): void {
  usageService = service;
}

function getUsageService(): IUsageService {
  if (!usageService) {
    throw new Error('UsageService has not been initialized');
  }
  return usageService;
}

class UsageStatsState {
  stats = $state<UsageStats | null>(null);

  async load(): Promise<void> {
    this.stats = await getUsageService().getStats();
  }

  /** Resolves `null` when the user declined the host confirmation. */
  async sendNow(): Promise<number | null> {
    const count = await getUsageService().sendNow();
    if (count !== null) await this.load();
    return count;
  }

  reset(): void {
    this.stats = null;
  }
}

export const usageStatsState = new UsageStatsState();

import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type {
  CommandExecuteArgs,
  Extension,
  ExtensionContext,
  ILogService,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';

const extensionId = manifest.id;

const workerContext = new WorkerExtensionContext();
workerContext.setExtensionId(extensionId);

const log = workerContext.getService<ILogService>('log');

class UsageStatsWorkerExtension implements Extension {
  onUnload = (): void => {};

  async initialize(_ctx: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    log.info('Usage Stats Tier 2 worker activated');
  }

  async deactivate(): Promise<void> {
    log.info('Usage Stats Tier 2 worker deactivated');
  }

  async executeCommand(commandId: string, _args?: CommandExecuteArgs): Promise<unknown> {
    if (commandId === 'open-usage-stats') {
      return { type: 'view', viewPath: `${extensionId}/DefaultView` };
    }
    throw new Error(`Unknown command: ${commandId}`);
  }
}

const usageStatsExtension = new UsageStatsWorkerExtension();

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, usageStatsExtension);

void usageStatsExtension.activate();

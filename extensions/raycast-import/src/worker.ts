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

class RaycastImportWorkerExtension implements Extension {
  onUnload = (): void => {};

  async initialize(_ctx: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    log.info('Raycast Import Tier 2 worker activated');
  }

  async deactivate(): Promise<void> {
    log.info('Raycast Import Tier 2 worker deactivated');
  }

  async executeCommand(commandId: string, _args?: CommandExecuteArgs): Promise<unknown> {
    if (commandId === 'import-raycast') {
      return { type: 'view', viewPath: `${extensionId}/DefaultView` };
    }
    throw new Error(`Unknown command: ${commandId}`);
  }
}

const raycastImportExtension = new RaycastImportWorkerExtension();

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, raycastImportExtension);

void raycastImportExtension.activate();

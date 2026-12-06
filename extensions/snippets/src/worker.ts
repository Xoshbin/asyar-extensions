import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type {
  CommandExecuteArgs,
  Extension,
  ExtensionContext,
  ExtensionResult,
  ILogService,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';

const extensionId = manifest.id;

const workerContext = new WorkerExtensionContext();
workerContext.setExtensionId(extensionId);

const log = workerContext.getService<ILogService>('log');

class SnippetsWorkerExtension implements Extension {
  onUnload = (): void => {};

  async initialize(_ctx: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    log.info('Snippets Tier 2 worker activated');
  }

  async deactivate(): Promise<void> {
    log.info('Snippets Tier 2 worker deactivated');
  }

  async search(_query: string): Promise<ExtensionResult[]> {
    return [];
  }

  async executeCommand(commandId: string, _args?: CommandExecuteArgs): Promise<unknown> {
    if (commandId === 'open-snippets') {
      return { type: 'view', viewPath: `${extensionId}/DefaultView` };
    }
    throw new Error(`Unknown command: ${commandId}`);
  }
}

const snippetsExtension = new SnippetsWorkerExtension();

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, snippetsExtension);

void snippetsExtension.activate();

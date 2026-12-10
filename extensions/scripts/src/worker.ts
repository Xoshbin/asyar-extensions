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

class ScriptsWorkerExtension implements Extension {
  onUnload = (): void => {};

  async initialize(_ctx: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    log.info('Scripts Tier 2 worker activated');
  }

  async deactivate(): Promise<void> {
    log.info('Scripts Tier 2 worker deactivated');
  }

  async search(_query: string): Promise<ExtensionResult[]> {
    // Dynamic script commands (cmd_scripts_dyn_*) are indexed directly in the
    // host Rust search engine; this export keeps manifest.searchable = true
    // active so the launcher's top search bar filters ScriptLibraryView.
    return [];
  }

  async executeCommand(commandId: string, _args?: CommandExecuteArgs): Promise<unknown> {
    if (commandId === 'script-library') {
      return { type: 'view', viewPath: `${extensionId}/ScriptLibraryView` };
    }
    throw new Error(`Unknown command: ${commandId}`);
  }
}

const scriptsExtension = new ScriptsWorkerExtension();

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, scriptsExtension);

void scriptsExtension.activate();

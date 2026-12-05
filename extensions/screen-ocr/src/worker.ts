import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type { Extension, ExtensionContext, IScreenService } from 'asyar-sdk/contracts';
import manifest from '../manifest.json';

export function createScreenOcrExtension(screen: IScreenService): Extension {
  return {
    onUnload: () => {},
    async initialize(_context: ExtensionContext): Promise<void> {},
    async activate(): Promise<void> {},
    async deactivate(): Promise<void> {},
    async executeCommand(commandId: string): Promise<unknown> {
      if (commandId === 'capture-text') {
        return await screen.captureText();
      }
      return undefined;
    },
  };
}

const ctx = new WorkerExtensionContext();
ctx.setExtensionId(manifest.id);

const screen = ctx.getService<IScreenService>('screen');
const ext = createScreenOcrExtension(screen);

extensionBridge.registerManifest(
  manifest as unknown as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(manifest.id, ext);

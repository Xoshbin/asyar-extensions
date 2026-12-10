import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type {
  IActionService,
  IClipboardHistoryService,
  IFeedbackService,
  ILogService,
  IOpenerService,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import { UrlOpenerExtension } from './urlOpener';

const extensionId = manifest.id;

const workerContext = new WorkerExtensionContext();
workerContext.setExtensionId(extensionId);

const log = workerContext.getService<ILogService>('log');
const opener = workerContext.getService<IOpenerService>('opener');
const clipboard = workerContext.getService<IClipboardHistoryService>('clipboard');
const feedback = workerContext.getService<IFeedbackService>('feedback');
const actions = workerContext.getService<IActionService>('actions');

const urlOpenerExtension = new UrlOpenerExtension({
  extensionId,
  log,
  opener,
  clipboard,
  feedback,
  actions,
});

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, urlOpenerExtension);

void (async () => {
  try {
    await urlOpenerExtension.activate();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`[${extensionId}] worker activate failed: ${msg}`);
  }
})();

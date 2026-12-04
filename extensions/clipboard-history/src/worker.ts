import { ExtensionContext } from 'asyar-sdk/worker';
import type { ExtensionResult, IClipboardHistoryService, ILogService } from 'asyar-sdk/contracts';
import manifest from '../manifest.json';

const context = new ExtensionContext();
context.setExtensionId(manifest.id);

const log = context.getService<ILogService>('log');
const clipboard = context.getService<IClipboardHistoryService>('clipboard');

async function activate(): Promise<void> {
  try {
    await clipboard.initialize();
    await clipboard.subscribeCapture();
    log.info('Clipboard History Tier 2 worker activated');
  } catch (err) {
    log.error(`Failed to activate Clipboard History worker: ${err}`);
  }
}

async function deactivate(): Promise<void> {
  try {
    await clipboard.unsubscribeCapture();
    log.info('Clipboard History Tier 2 worker deactivated');
  } catch (err) {
    log.error(`Failed to deactivate Clipboard History worker: ${err}`);
  }
}

export async function search(query: string): Promise<ExtensionResult[]> {
  if (!query.trim()) {
    return [
      {
        id: 'clipboard-history-open',
        title: 'Clipboard History',
        subtitle: 'View and manage clipboard history',
        icon: 'assets/icon.png',
        score: 0.9,
        type: 'view',
        action: async () => {
          await executeCommand('show-clipboard');
        },
      },
    ];
  }
  return [];
}

export async function executeCommand(commandId: string): Promise<unknown> {
  if (commandId === 'show-clipboard') {
    return { type: 'view', viewPath: `${manifest.id}/DefaultView` };
  }
  throw new Error(`Unknown command: ${commandId}`);
}

self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'asyar:worker:deactivate') {
    await deactivate();
    return;
  }

  if (msg.type === 'asyar:worker:command') {
    try {
      const result = await executeCommand(msg.commandId);
      self.postMessage({ type: 'asyar:worker:response', id: msg.id, result });
    } catch (error) {
      self.postMessage({
        type: 'asyar:worker:response',
        id: msg.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (msg.type === 'asyar:worker:search') {
    try {
      const results = await search(msg.query ?? '');
      self.postMessage({ type: 'asyar:worker:response', id: msg.id, result: results });
    } catch (error) {
      self.postMessage({
        type: 'asyar:worker:response',
        id: msg.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
});

self.postMessage({ type: 'asyar:extension:loaded', extensionId: manifest.id, role: 'worker' });
void activate();

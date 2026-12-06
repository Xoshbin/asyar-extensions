import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type {
  CommandExecuteArgs,
  Extension,
  ExtensionContext,
  ExtensionResult,
  IFeedbackService,
  ILogService,
  INotesService,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import { splitQuickCapture } from './quickCapture';

const extensionId = manifest.id;

const workerContext = new WorkerExtensionContext();
workerContext.setExtensionId(extensionId);

const log = workerContext.getService<ILogService>('log');
const notes = workerContext.getService<INotesService>('notes');
const feedback = workerContext.getService<IFeedbackService>('feedback');

function todayIsoTitle(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

class NotesWorkerExtension implements Extension {
  onUnload = (): void => {};

  async initialize(_ctx: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    log.info('Notes Tier 2 worker activated');
  }

  async deactivate(): Promise<void> {
    log.info('Notes Tier 2 worker deactivated');
  }

  async search(_query: string): Promise<ExtensionResult[]> {
    return [];
  }

  async executeCommand(commandId: string, args?: CommandExecuteArgs): Promise<unknown> {
    const userArgs = (args?.arguments ?? {}) as Record<string, unknown>;

    if (commandId === 'open-notes') {
      return { type: 'view', viewPath: `${extensionId}/DefaultView` };
    }

    if (commandId === 'quick-note') {
      const text = String(userArgs.text ?? '').trim();
      if (text) {
        const { title, body } = splitQuickCapture(text);
        await notes.create(title, body);
        await feedback.report({
          kind: 'manual',
          severity: 'success',
          retryable: false,
          context: { message: 'Note saved' },
        });
      }
      return { type: 'no-view' };
    }

    if (commandId === 'new-sticky') {
      await notes.stickyNew();
      return { type: 'no-view' };
    }

    if (commandId === 'append-today') {
      const text = String(userArgs.text ?? '').trim();
      if (text) {
        const title = todayIsoTitle();
        const existing = await notes.get(title);
        if (existing) {
          await notes.append(existing.id, text);
        } else {
          await notes.create(title, text);
        }
        await feedback.report({
          kind: 'manual',
          severity: 'success',
          retryable: false,
          context: { message: 'Added to today' },
        });
      }
      return { type: 'no-view' };
    }

    throw new Error(`Unknown command: ${commandId}`);
  }
}

const notesExtension = new NotesWorkerExtension();

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, notesExtension);

void notesExtension.activate();

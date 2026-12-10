import {
  ClipboardItemType,
  type Extension,
  type ExtensionContext,
  type ExtensionResult,
  type IActionService,
  type IClipboardHistoryService,
  type IFeedbackService,
  type ILogService,
  type IOpenerService,
} from 'asyar-sdk/contracts';
import { parseUrl } from './parseUrl';

export const URL_ROW_ID = 'url_opener_open';
export const OPEN_URL_ACTION_ID = 'open-url';
export const COPY_URL_ACTION_ID = 'copy-url';

export interface UrlOpenerDeps {
  extensionId: string;
  log: ILogService;
  opener: IOpenerService;
  clipboard: IClipboardHistoryService;
  feedback: IFeedbackService;
  actions: IActionService;
}

function urlFromPayload(payload: unknown): string | null {
  const url = (payload as { url?: unknown } | undefined)?.url;
  return typeof url === 'string' ? url : null;
}

export class UrlOpenerExtension implements Extension {
  private enabled = true;

  constructor(private readonly deps: UrlOpenerDeps) {}

  async initialize(_context: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    this.enabled = true;
    this.deps.actions.registerActionHandler(OPEN_URL_ACTION_ID, async (payload) => {
      await this.openUrl(payload);
    });
    this.deps.actions.registerActionHandler(COPY_URL_ACTION_ID, async (payload) => {
      await this.copyUrl(payload);
    });
    this.deps.log.info(`[${this.deps.extensionId}] worker activated`);
  }

  async deactivate(): Promise<void> {
    this.enabled = false;
  }

  async executeCommand(): Promise<unknown> {
    return undefined;
  }

  async search(query: string): Promise<ExtensionResult[]> {
    if (!this.enabled) return [];
    const url = parseUrl(query);
    if (!url) return [];
    return [
      {
        id: URL_ROW_ID,
        score: 1.0,
        title: 'Open in Browser',
        subtitle: url,
        type: 'result',
        icon: 'icon:globe',
        priority: 'top',
        primaryActionLabel: 'Open',
        action: () => {},
        actionId: OPEN_URL_ACTION_ID,
        actionPayload: { url },
        actions: [
          {
            id: 'url-opener:copy-url',
            label: 'Copy URL',
            description: 'Copy URL to clipboard',
            icon: 'icon:copy',
            shortcut: 'Mod+Shift+C',
            actionId: COPY_URL_ACTION_ID,
            actionPayload: { url },
          },
        ],
      },
    ];
  }

  async openUrl(payload: unknown): Promise<void> {
    const url = urlFromPayload(payload);
    if (!url) return;
    try {
      await this.deps.opener.openUrl(url);
    } catch (err) {
      void this.deps.feedback.report({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: `Failed to open ${url}` },
        developerDetail: String(err),
      });
    }
  }

  async copyUrl(payload: unknown): Promise<void> {
    const url = urlFromPayload(payload);
    if (!url) return;
    const now = Date.now();
    await this.deps.clipboard.writeToClipboard({
      id: `url-opener-${now}`,
      type: ClipboardItemType.Text,
      content: url,
      createdAt: now,
      favorite: false,
    });
    await this.deps.feedback.showHUD('Copied URL');
  }
}

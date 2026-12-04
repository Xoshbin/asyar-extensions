// ───────────────────────────────────────────────────────────────────────────
// worker.ts — SDK Playground Tier 2 worker entry, loaded by dist/worker.html.
//
// Owns every long-lived concern:
//   - Scheduled tick handlers (tick-test, tick-test-fast) → logs.scheduling
//   - Notification-action commandIds (notif-extend, notif-stop) [step 3]
//   - Timer fire commandIds (timer-ring, timer-snooze)         [step 3]
//   - greet command                                            [step 6]
//   - image-icon command (512px PNG icon probe)
//   - System events + Application push subscriptions           [step 2]
//   - StatusBar tray registration + click callbacks            [step 4]
//   - RPC handlers for view-initiated actions
//
// Imports come from `asyar-sdk/worker` (role-asserted) and
// `asyar-sdk/contracts` (pure types).
// ───────────────────────────────────────────────────────────────────────────

import { ExtensionContext as WorkerExtensionContext, extensionBridge } from 'asyar-sdk/worker';
import type {
  Extension,
  ExtensionContext,
  CommandExecuteArgs,
  IApplicationService,
  ICommandService,
  IFileSystemWatcherService,
  ILogService,
  IFeedbackService,
  INetworkService,
  IShellService,
  IStatusBarService,
  ISystemEventsService,
  IToolsService,
  ExtensionStateProxy,
} from 'asyar-sdk/contracts';

import manifest from '../manifest.json';
import {
  STATE_KEYS,
  LOG_CAPS,
  type AgentNote,
  type ApplicationPushKind,
  type DynamicCommandsLogEntry,
  type DynamicRegisteredEntry,
  type GreetLast,
  type NotifActionLogEntry,
  type SystemEventKind,
  type TickEvent,
  type TimerFireLogEntry,
  type WorkerShellProbe,
} from './stateKeys';
import { appendBounded } from './lib/logBuffer';
import { parseGreetArgs, buildGreeting } from './lib/greet';
import { createSystemEventsController } from './worker/subscriptions/systemEvents';
import { createApplicationPushController } from './worker/subscriptions/application';
import { createFsWatchController } from './worker/subscriptions/fsWatch';
import { createStatusBarController } from './worker/tray/trayController';
import { createWorkerWebSocketProbe } from './worker/websocketProbe';

const extensionId = manifest.id;

const workerContext = new WorkerExtensionContext();
workerContext.setExtensionId(extensionId);

const log = workerContext.getService<ILogService>('log');
const commandsService = workerContext.getService<ICommandService>('commands');
const notifier = workerContext.getService<IFeedbackService>('feedback');
const applicationService = workerContext.getService<IApplicationService>('application');
const systemEventsService = workerContext.getService<ISystemEventsService>('systemEvents');
const statusBarService = workerContext.getService<IStatusBarService>('statusBar');
const fsWatcherService = workerContext.getService<IFileSystemWatcherService>('fsWatcher');
const stateProxy = workerContext.getService<ExtensionStateProxy>('state');
const toolsService = workerContext.getService<IToolsService>('tools');
const shellService = workerContext.getService<IShellService>('shell');
const networkService = workerContext.getService<INetworkService>('network');

// ───────────────────────────────────────────────────────────────────────────
// Push subscription controllers — worker-owned so they survive view Dormant.
// ───────────────────────────────────────────────────────────────────────────
const systemEventsController = createSystemEventsController({
  service: systemEventsService,
  state: stateProxy,
});
const applicationPushController = createApplicationPushController({
  service: applicationService,
  state: stateProxy,
});
const trayController = createStatusBarController({
  statusBar: statusBarService,
  state: stateProxy,
});
const fsWatchController = createFsWatchController({
  service: fsWatcherService,
  state: stateProxy,
});
const webSocketProbe = createWorkerWebSocketProbe({
  network: networkService,
  state: stateProxy,
});

// ───────────────────────────────────────────────────────────────────────────
// Helpers: bounded append to a state-key log.
// ───────────────────────────────────────────────────────────────────────────
async function appendToLog<T>(key: string, entry: T, cap: number): Promise<void> {
  const current = ((await stateProxy.get(key)) as T[] | null) ?? [];
  const next = appendBounded(current, entry, cap);
  await stateProxy.set(key, next);
}

// ───────────────────────────────────────────────────────────────────────────
// Scheduling dispatcher — the tick-test / tick-test-fast path.
// ───────────────────────────────────────────────────────────────────────────
async function recordTick(commandId: string, args: Record<string, unknown>): Promise<void> {
  const scheduledTick = args?.scheduledTick === true;
  const entry: TickEvent = {
    at: Date.now(),
    isScheduled: scheduledTick,
    commandId,
    args,
  };
  await appendToLog(STATE_KEYS.logsScheduling, entry, LOG_CAPS[STATE_KEYS.logsScheduling]);

  // Only the canonical 60-s command drives its own search-result subtitle.
  if (commandId === 'tick-test') {
    const allTicks =
      ((await stateProxy.get(STATE_KEYS.logsScheduling)) as TickEvent[] | null) ?? [];
    const forCmd = allTicks.filter((t) => t.commandId === 'tick-test');
    const last = forCmd[forCmd.length - 1];
    if (last) {
      const hh = new Date(last.at).toLocaleTimeString(undefined, {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      await commandsService
        .updateCommandMetadata('tick-test', {
          subtitle: `Ticked ${forCmd.length} times · Last: ${hh}`,
        })
        .catch((err: unknown) => log.warn(`updateCommandMetadata failed: ${describe(err)}`));
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Notification-action dispatcher — notif-extend / notif-stop commandIds.
// Fires when the user clicks an action button on an OS notification; the
// handler must survive view Dormant, which is why it lives in the worker.
// ───────────────────────────────────────────────────────────────────────────
async function recordNotifAction(
  commandId: string,
  rawArgs: Record<string, unknown>,
): Promise<void> {
  const userArgs =
    ((rawArgs as { arguments?: Record<string, unknown> }).arguments as
      Record<string, unknown> | undefined) ?? rawArgs;
  const note =
    commandId === 'notif-extend'
      ? `☕ extend by ${String(userArgs.minutes ?? '?')}m`
      : '\u{1F6D1} stop requested';
  const entry: NotifActionLogEntry = {
    at: Date.now(),
    commandId,
    args: userArgs,
    note,
  };
  const current =
    ((await stateProxy.get(STATE_KEYS.logsNotifActions)) as NotifActionLogEntry[] | null) ?? [];
  await stateProxy.set(
    STATE_KEYS.logsNotifActions,
    appendBounded(current, entry, LOG_CAPS[STATE_KEYS.logsNotifActions]),
  );
}

// ───────────────────────────────────────────────────────────────────────────
// Timer-fire dispatcher — timer-ring / timer-snooze commandIds fire when a
// one-shot timer's deadline arrives (Rust scheduler → launcher bridge →
// worker iframe). Must land in state so the view picks it up on its next
// mount even if it was Dormant at fire time.
// ───────────────────────────────────────────────────────────────────────────
async function recordTimerFire(commandId: string, rawArgs: Record<string, unknown>): Promise<void> {
  const userArgs =
    ((rawArgs as { arguments?: Record<string, unknown> }).arguments as
      Record<string, unknown> | undefined) ?? rawArgs;
  const note =
    commandId === 'timer-ring'
      ? `⏰ ring (${String(userArgs.label ?? 'no label')})`
      : `\u{1F4A4} snooze — rescheduled ${String(userArgs.minutes ?? '?')} min`;
  const entry: TimerFireLogEntry = {
    at: Date.now(),
    commandId,
    args: userArgs,
    note,
  };
  const current =
    ((await stateProxy.get(STATE_KEYS.logsTimerFires)) as TimerFireLogEntry[] | null) ?? [];
  await stateProxy.set(
    STATE_KEYS.logsTimerFires,
    appendBounded(current, entry, LOG_CAPS[STATE_KEYS.logsTimerFires]),
  );
}

// ───────────────────────────────────────────────────────────────────────────
// Extension impl — background-commands dispatch.
// ───────────────────────────────────────────────────────────────────────────
class SDKPlaygroundWorkerExtension implements Extension {
  async initialize(_ctx: ExtensionContext): Promise<void> {}

  async activate(): Promise<void> {
    log.info(`[${extensionId}] worker activated`);
    // Re-install any push subscriptions whose flag is set in state. This
    // covers the "launcher relaunched while a subscription was active"
    // path — the view never gets a chance to toggle them back on.
    const sysDesired =
      ((await stateProxy.get(STATE_KEYS.subsSystemEvents)) as Partial<
        Record<SystemEventKind, boolean>
      > | null) ?? {};
    await systemEventsController.applyDesired(sysDesired);
    const appDesired =
      ((await stateProxy.get(STATE_KEYS.subsApplication)) as Partial<
        Record<ApplicationPushKind, boolean>
      > | null) ?? {};
    await applicationPushController.applyDesired(appDesired);

    // Re-register tray items that were active before this launch.
    await trayController.bootFromState();

    // Resume any prior fs.watch session so a launcher relaunch doesn't drop
    // the user's active watch — the view never gets a chance to flip the
    // toggle back on if it's Dormant or unmounted at boot.
    await fsWatchController.bootFromState();

    // Register dynamic commands — fires from worker activate so they
    // appear in root search the moment the extension is enabled, and
    // survive view eviction.
    try {
      await commandsService.replaceDynamicCommands(DYNAMIC_REGISTRATIONS);
      await publishDynamicRegisteredState();
      log.info(`[${extensionId}] registered ${DYNAMIC_REGISTRATIONS.length} dynamic commands`);
    } catch (err: unknown) {
      log.warn(`replaceDynamicCommands failed: ${describe(err)}`);
    }

    // Agent tools — register every tool declared in manifest.json with a
    // matching handler. AI agents that include this extension's tools in
    // their tool set will see them and can call them.
    for (const toolDecl of manifest.tools ?? []) {
      const handler = AGENT_TOOL_HANDLERS[toolDecl.id];
      if (!handler) {
        log.warn(`no handler for tool '${toolDecl.id}' — skipping registration`);
        continue;
      }
      try {
        await toolsService.registerTool(toolDecl, handler);
        log.info(`[${extensionId}] registered agent tool: ${toolDecl.id}`);
      } catch (err: unknown) {
        log.warn(`registerTool(${toolDecl.id}) failed: ${describe(err)}`);
      }
    }

    // Web Search Engine SPI — register engine declared in manifest
    try {
      workerContext.ai.registerWebSearchEngine({
        id: 'playground-search',
        search: async (query) => {
          log.info(
            `[${extensionId}] playground-search query="${query.query}" limit=${query.limit}`,
          );
          return {
            sources: [
              {
                title: `Playground Results for: ${query.query}`,
                url: `https://playground.example.com/search?q=${encodeURIComponent(query.query)}`,
              },
            ],
            results: [
              {
                title: `Playground Results for: ${query.query}`,
                url: `https://playground.example.com/search?q=${encodeURIComponent(query.query)}`,
                snippet: `Mock search hit from SDK Playground worker for query: "${query.query}". Grounding SPI is working!`,
              },
            ],
          };
        },
      });
      log.info(`[${extensionId}] registered web search engine: playground-search`);
    } catch (err: unknown) {
      log.warn(`registerWebSearchEngine failed: ${describe(err)}`);
    }

    // AI Model & Inference Providers SPI — register provider declared in manifest
    try {
      workerContext.ai.registerAiProvider({
        id: 'playground-llm',
        completeStream: async (request, onChunk, signal) => {
          log.info(
            `[${extensionId}] playground-llm request model="${request.modelId}" messages=${request.messages.length}`,
          );
          const prompt = request.messages[request.messages.length - 1]?.content ?? '';
          const responseText = `Hello from Playground LLM! You said: "${prompt}". Inference SPI streaming is working seamlessly!`;

          // Stream chunks word by word with slight delay
          const words = responseText.split(' ');
          for (let i = 0; i < words.length; i++) {
            if (signal.aborted) {
              log.info(`[${extensionId}] playground-llm stream aborted`);
              return;
            }
            const word = (i === 0 ? '' : ' ') + words[i];
            onChunk({ type: 'token', token: word });
            // Small pause for realistic streaming feel
            await new Promise((r) => setTimeout(r, 40));
          }
        },
        listModels: async () => {
          return [
            { id: 'mock-fast-model', label: 'Mock Fast Model (Playground)', contextWindow: 32768 },
            {
              id: 'mock-reasoning-model',
              label: 'Mock Reasoning Model (Playground)',
              contextWindow: 65536,
            },
            {
              id: 'mock-dynamic-model',
              label: 'Mock Dynamic Model (Fetched from Worker)',
              contextWindow: 128000,
            },
          ];
        },
      });
      log.info(`[${extensionId}] registered AI provider: playground-llm`);
    } catch (err: unknown) {
      log.warn(`registerAiProvider failed: ${describe(err)}`);
    }

    // Web Content Scraper / Markdown Reader SPI — register reader declared in manifest
    try {
      workerContext.ai.registerWebReader({
        id: 'playground-reader',
        read: async (query, signal) => {
          log.info(`[${extensionId}] playground-reader url="${query.url}"`);
          return {
            url: query.url,
            title: `Extracted: ${query.url}`,
            content: `# Mock Reader Output for ${query.url}\n\nThis is clean, extracted markdown content generated by the **SDK Playground** web reader SPI handler.\n\n- Requested URL: \`${query.url}\`\n- Timestamp: ${new Date().toISOString()}\n- Status: OK\n\n> The Web Reader SPI is working end-to-end!`,
            status: 200,
            metadata: {
              reader: 'playground-reader',
              extractedAt: new Date().toISOString(),
            },
          };
        },
      });
      log.info(`[${extensionId}] registered web reader: playground-reader`);
    } catch (err: unknown) {
      log.warn(`registerWebReader failed: ${describe(err)}`);
    }

    // Cloud / Remote File Search SPI — register file search provider declared in manifest
    try {
      workerContext.files.registerFileSearchProvider({
        id: 'playground-drive',
        search: async (query, signal) => {
          log.info(`[${extensionId}] playground-drive query="${query.query}" limit=${query.limit}`);
          const q = query.query.toLowerCase();
          const mockDocuments = [
            {
              id: 'doc-plan-2026',
              title: 'Q3 Financial & Operational Plan 2026',
              container: 'Finance / Corporate Planning',
              url: 'https://docs.google.com/spreadsheets/d/mock-plan-2026',
              icon: 'icon:table',
              mimeType: 'application/vnd.google-apps.spreadsheet',
              modifiedAt: Date.now() - 3600_000 * 2,
              size: 104_8576,
            },
            {
              id: 'doc-roadmap-2026',
              title: 'Engineering Architecture & Roadmap 2026',
              container: 'Engineering / Core',
              url: 'https://notion.so/mock-roadmap-2026',
              icon: 'icon:document',
              mimeType: 'text/markdown',
              modifiedAt: Date.now() - 3600_000 * 24,
              size: 25_600,
            },
            {
              id: 'doc-brand-guidelines',
              title: 'Asyar Brand Guidelines & Identity',
              container: 'Design / Assets',
              url: 'https://drive.google.com/file/d/mock-brand-guidelines',
              icon: 'icon:photo',
              mimeType: 'application/pdf',
              modifiedAt: Date.now() - 3600_000 * 48,
              size: 5_242_880,
            },
          ];

          return mockDocuments.filter(
            (doc) => doc.title.toLowerCase().includes(q) || doc.container.toLowerCase().includes(q),
          );
        },
      });
      log.info(`[${extensionId}] registered file search provider: playground-drive`);
    } catch (err: unknown) {
      log.warn(`registerFileSearchProvider failed: ${describe(err)}`);
    }
  }

  async deactivate(): Promise<void> {
    systemEventsController.shutdown();
    applicationPushController.shutdown();
    await trayController.shutdown();
    await fsWatchController.shutdown();
    await webSocketProbe.disconnect();
    // Drop dynamic registrations on deactivate so a disabled extension
    // doesn't leave stale items in root search. Re-enable will re-register.
    try {
      await commandsService.replaceDynamicCommands([]);
      await stateProxy.set(STATE_KEYS.dynamicRegistered, []);
    } catch (err: unknown) {
      log.warn(`replaceDynamicCommands([]) on deactivate failed: ${describe(err)}`);
    }
    // Drop every agent tool registration on deactivate so a disabled
    // extension's tools don't appear in agent tool listings.
    for (const toolDecl of manifest.tools ?? []) {
      try {
        await toolsService.unregisterTool(toolDecl.id);
      } catch (err: unknown) {
        log.warn(`unregisterTool(${toolDecl.id}) failed: ${describe(err)}`);
      }
    }
    log.info(`[${extensionId}] worker deactivated`);
  }

  async executeCommand(commandId: string, args?: CommandExecuteArgs): Promise<unknown> {
    const rawArgs = (args ?? {}) as Record<string, unknown>;
    switch (commandId) {
      case 'tick-test':
      case 'tick-test-fast':
        await recordTick(commandId, rawArgs);
        return;

      case 'notif-extend':
      case 'notif-stop':
        await recordNotifAction(commandId, rawArgs);
        return;

      case 'timer-ring':
      case 'timer-snooze':
        await recordTimerFire(commandId, rawArgs);
        return;

      case 'greet':
        await handleGreet(rawArgs);
        return;

      case 'run-echo':
        runWorkerShellProbe();
        return;

      case 'image-icon':
        await announceImageIcon();
        return;

      default:
        if (DYNAMIC_IDS.has(commandId)) {
          await recordDynamicExecute(commandId, rawArgs);
          return;
        }
        return undefined;
    }
  }

  onUnload = (): void => {};
}

// ───────────────────────────────────────────────────────────────────────────
// Dynamic commands smoke test — registers three runtime commands and
// tracks each execution. Demonstrates the full round trip: launcher
// surfaces them in root search; Tab on a selection promotes into
// argument mode (when the registration declares args); the worker's
// `executeCommand` receives the dynamic id back.
// ───────────────────────────────────────────────────────────────────────────
const DYNAMIC_REGISTRATIONS = [
  {
    id: 'sc-lights',
    name: 'Set Lights',
    description: 'Smoke test: dynamic command with one optional text arg',
    arguments: [{ name: 'value', type: 'text' as const, placeholder: 'e.g. 85' }],
  },
  {
    id: 'sc-weather',
    name: 'Check Weather',
    description: 'Smoke test: dynamic command with one optional text arg',
    arguments: [{ name: 'city', type: 'text' as const, placeholder: 'e.g. Berlin' }],
  },
  {
    id: 'sc-noop',
    name: 'Run Quick Action',
    description: 'Smoke test: dynamic command with no arguments',
  },
];

const DYNAMIC_IDS = new Set(DYNAMIC_REGISTRATIONS.map((r) => r.id));

async function publishDynamicRegisteredState(): Promise<void> {
  const summary: DynamicRegisteredEntry[] = DYNAMIC_REGISTRATIONS.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
  }));
  await stateProxy.set(STATE_KEYS.dynamicRegistered, summary);
}

async function recordDynamicExecute(
  commandId: string,
  rawArgs: Record<string, unknown>,
): Promise<void> {
  const userArgs =
    ((rawArgs as { arguments?: Record<string, unknown> }).arguments as
      Record<string, unknown> | undefined) ?? {};
  const entry: DynamicCommandsLogEntry = {
    at: Date.now(),
    commandId,
    args: userArgs,
  };
  await appendToLog(
    STATE_KEYS.logsDynamicCommands,
    entry,
    LOG_CAPS[STATE_KEYS.logsDynamicCommands],
  );
}

// ───────────────────────────────────────────────────────────────────────────
// Agent tool handler — `playground_text_stats`.
//
// Called by the agent runtime when the AI decides to invoke this tool. The
// `args` shape follows the JSON Schema declared in manifest.json, so for
// `playground_text_stats` it will be `{ text: string }`. The return value is
// serialised back to the AI as the tool result; keep it simple JSON.
//
// TODO(you): implement the body. Suggested behaviour: parse `args.text`,
// compute character count, word count, and the longest word, then return
// them as `{ characters, words, longestWord }`. Feel free to compute
// different stats — the AI can interpret whatever you return.
// ───────────────────────────────────────────────────────────────────────────
async function handleTextStatsTool(args: unknown): Promise<unknown> {
  const text =
    typeof (args as { text?: unknown })?.text === 'string' ? (args as { text: string }).text : '';

  if (text.length === 0) {
    return { characters: 0, words: 0, longestWord: null };
  }

  // Word-boundary regex handles punctuation correctly
  // ("don't" → "don" + "t" with `\b\w+\b`; close enough for a demo).
  const words = text.match(/\b\w+\b/g) ?? [];
  const longestWord = words.reduce((longest, w) => (w.length > longest.length ? w : longest), '');

  return {
    // [...text].length is grapheme-aware (counts emojis as 1 each instead
    // of 2 UTF-16 code units), closer to what humans mean by "characters".
    characters: [...text].length,
    words: words.length,
    longestWord: longestWord || null,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Agent tool handler — `playground_save_note` and `playground_list_notes`.
//
// Demonstrates a tool composing with another SDK service. The handler
// reads/writes via stateProxy, which is SQLite-backed and scoped per
// extension — so notes survive launcher restarts and don't collide with
// other extensions' state. This is the foundation for AI cross-session
// memory: the agent saves a fact in one conversation, lists it in another.
// ───────────────────────────────────────────────────────────────────────────
async function handleSaveNoteTool(args: unknown): Promise<unknown> {
  const note =
    typeof (args as { note?: unknown })?.note === 'string'
      ? (args as { note: string }).note.trim()
      : '';

  if (!note) {
    return { saved: false, error: 'note must be a non-empty string' };
  }

  const entry: AgentNote = { id: crypto.randomUUID(), note, at: Date.now() };
  const existing = ((await stateProxy.get(STATE_KEYS.agentNotes)) as AgentNote[] | null) ?? [];
  await stateProxy.set(STATE_KEYS.agentNotes, [...existing, entry]);

  return { saved: true, id: entry.id, total: existing.length + 1 };
}

async function handleListNotesTool(_args: unknown): Promise<unknown> {
  const notes = ((await stateProxy.get(STATE_KEYS.agentNotes)) as AgentNote[] | null) ?? [];
  return { count: notes.length, notes };
}

// Map of tool id → handler. Drives both register (in activate) and
// unregister (in deactivate). New tools: add a manifest entry, write a
// handler above, and add the row here.
const AGENT_TOOL_HANDLERS: Record<string, (args: unknown) => Promise<unknown>> = {
  playground_text_stats: handleTextStatsTool,
  playground_save_note: handleSaveNoteTool,
  playground_list_notes: handleListNotesTool,
};

// ───────────────────────────────────────────────────────────────────────────
// Worker-driven shell spawn — invoked by the `run-echo` background command.
// This is the exact case the old runtime trust prompt could never satisfy:
// selecting a background command hides the launcher window, so a per-spawn
// "trust this binary?" dialog was unanswerable and the SDK's IPC call timed
// out. `echo` is declared in permissionArgs["shell:spawn"], so its trust is
// seeded when the user accepts the install/enable consent, and this background
// spawn runs with no prompt. The result is mirrored to state so the Shell
// section can show it.
// ───────────────────────────────────────────────────────────────────────────
function runWorkerShellProbe(): void {
  const at = Date.now();
  let stdout = '';
  try {
    const handle = shellService.spawn({ program: 'echo', args: ['hello from the worker'] });
    handle.onChunk((chunk) => {
      if (chunk.stream === 'stdout') stdout += chunk.data;
    });
    handle.onDone((exitCode) => {
      log.info(`[${extensionId}] worker echo spawn done (exit ${exitCode ?? '?'})`);
      void stateProxy.set(STATE_KEYS.workerShellProbe, {
        at,
        program: 'echo',
        status: 'ok',
        exitCode: exitCode ?? null,
        output: stdout.trim(),
      } satisfies WorkerShellProbe);
    });
    handle.onError(({ code, message }) => {
      log.warn(`[${extensionId}] worker echo spawn failed: [${code}] ${message}`);
      void stateProxy.set(STATE_KEYS.workerShellProbe, {
        at,
        program: 'echo',
        status: 'error',
        error: `[${code}] ${message}`,
      } satisfies WorkerShellProbe);
    });
  } catch (err: unknown) {
    log.warn(`worker shell probe threw: ${describe(err)}`);
    void stateProxy.set(STATE_KEYS.workerShellProbe, {
      at,
      program: 'echo',
      status: 'error',
      error: `[PROBE_THREW] ${describe(err)}`,
    } satisfies WorkerShellProbe);
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Image icon probe — the command exists for its icon: a 512px PNG in
// public/icons/. Running it only confirms the row is a real command.
// ───────────────────────────────────────────────────────────────────────────
async function announceImageIcon(): Promise<void> {
  try {
    await notifier.sendBackground({
      title: 'Image Icon Probe',
      body: 'This command uses a 512px PNG icon.',
    });
  } catch (err: unknown) {
    log.warn(`image icon notification failed: ${describe(err)}`);
  }
}

// ───────────────────────────────────────────────────────────────────────────
// greet dispatcher — §4.2 resolution: use notification.send, not feedback.
// ───────────────────────────────────────────────────────────────────────────
async function handleGreet(rawArgs: Record<string, unknown>): Promise<void> {
  const nested =
    ((rawArgs as { arguments?: Record<string, unknown> }).arguments as
      Record<string, unknown> | undefined) ?? {};
  const parsed = parseGreetArgs(nested);
  const greeting = buildGreeting(parsed);

  const entry: GreetLast = {
    at: Date.now(),
    greeting,
    args: nested,
  };
  await stateProxy.set(STATE_KEYS.greetLast, entry);

  try {
    await notifier.sendBackground({ title: 'Greet', body: greeting });
  } catch (err: unknown) {
    log.warn(`greet notification failed: ${describe(err)}`);
  }
}

const workerExtension = new SDKPlaygroundWorkerExtension();

extensionBridge.registerManifest(
  manifest as Parameters<typeof extensionBridge.registerManifest>[0],
);
extensionBridge.registerExtensionImplementation(extensionId, workerExtension);

// ───────────────────────────────────────────────────────────────────────────
// RPC handlers — view-initiated.
// ───────────────────────────────────────────────────────────────────────────

// simulateScheduledTick — fires the same path as a real scheduler tick but
// with scheduledTick=false so the section UI can distinguish the origin.
workerContext.onRequest<{ commandId?: string }, void>('simulateScheduledTick', async (payload) => {
  const cid = payload?.commandId === 'tick-test-fast' ? 'tick-test-fast' : 'tick-test';
  await recordTick(cid, { scheduledTick: false, source: 'manual' });
});

// clearLog — wipe any rolling log by key.
workerContext.onRequest<{ logKey?: string }, void>('clearLog', async (payload) => {
  const key = payload?.logKey;
  if (!key) return;
  await stateProxy.set(key, []);
});

// toggleSubscription — flip a per-kind push subscription on/off and persist
// the resulting map so worker boot reinstalls the desired set.
workerContext.onRequest<
  { surface?: 'systemEvents' | 'application'; kind?: string; enabled?: boolean },
  void
>('toggleSubscription', async (payload) => {
  const surface = payload?.surface;
  const kind = payload?.kind;
  const enabled = payload?.enabled === true;
  if (!surface || !kind) return;

  if (surface === 'systemEvents') {
    const current =
      ((await stateProxy.get(STATE_KEYS.subsSystemEvents)) as Partial<
        Record<SystemEventKind, boolean>
      > | null) ?? {};
    const next = { ...current, [kind]: enabled } as Partial<Record<SystemEventKind, boolean>>;
    await stateProxy.set(STATE_KEYS.subsSystemEvents, next);
    await systemEventsController.applyDesired(next);
  } else if (surface === 'application') {
    const current =
      ((await stateProxy.get(STATE_KEYS.subsApplication)) as Partial<
        Record<ApplicationPushKind, boolean>
      > | null) ?? {};
    const next = { ...current, [kind]: enabled } as Partial<Record<ApplicationPushKind, boolean>>;
    await stateProxy.set(STATE_KEYS.subsApplication, next);
    await applicationPushController.applyDesired(next);
  }
});

// resetCounters — wipe per-kind count + last payload for a surface.
workerContext.onRequest<{ surface?: 'systemEvents' | 'application' }, void>(
  'resetCounters',
  async (payload) => {
    if (payload?.surface === 'systemEvents') {
      await stateProxy.set(STATE_KEYS.countersSystemEvents, {});
    } else if (payload?.surface === 'application') {
      await stateProxy.set(STATE_KEYS.countersApplication, {});
    }
  },
);

// ───────────────────────────────────────────────────────────────────────────
// StatusBar RPCs — worker owns registration, click callbacks, tray state.
// ───────────────────────────────────────────────────────────────────────────
workerContext.onRequest<{ icon?: string; tooltip?: string }, { ok: boolean; error?: string }>(
  'statusBar.registerCoffee',
  async (payload) => {
    try {
      await trayController.registerCoffee(
        payload?.icon ?? '☕',
        payload?.tooltip ?? 'Coffee — SDK Playground',
      );
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

workerContext.onRequest<Record<string, never>, { ok: true }>(
  'statusBar.unregisterCoffee',
  async () => {
    await trayController.unregisterCoffee();
    return { ok: true };
  },
);

workerContext.onRequest<Record<string, never>, { ok: boolean; error?: string }>(
  'statusBar.registerMusic',
  async () => {
    try {
      await trayController.registerMusic();
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

workerContext.onRequest<Record<string, never>, { ok: true }>(
  'statusBar.unregisterMusic',
  async () => {
    await trayController.unregisterMusic();
    return { ok: true };
  },
);

workerContext.onRequest<Record<string, never>, { ok: false; error: string }>(
  'statusBar.tryInvalid',
  async () => ({ ok: false, error: await trayController.tryInvalid() }),
);

// network.workerWebSocketProbe — the worker opens the socket and mirrors its
// callback result through state. The view never owns this handle, making the
// role boundary observable in the Network tab.
workerContext.onRequest<{ url?: string }, { ok: boolean }>(
  'network.workerWebSocketProbe',
  async (payload) => {
    const url = payload?.url?.trim() || 'wss://echo.websocket.org';
    return webSocketProbe.connect(url);
  },
);

// ───────────────────────────────────────────────────────────────────────────
// FileSystemWatcher RPCs — view drives start/stop/reset, worker holds the
// handle so events keep arriving while the view is Dormant.
// ───────────────────────────────────────────────────────────────────────────
workerContext.onRequest<{ path?: string }, { ok: boolean; error?: string }>(
  'fsWatch.start',
  async (payload) => {
    const path = payload?.path?.trim();
    if (!path) {
      return { ok: false, error: 'path is required' };
    }
    try {
      await fsWatchController.startWatching(path);
      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

workerContext.onRequest<Record<string, never>, { ok: true }>('fsWatch.stop', async () => {
  await fsWatchController.stopWatching();
  return { ok: true };
});

workerContext.onRequest<Record<string, never>, { ok: true }>('fsWatch.reset', async () => {
  await stateProxy.set(STATE_KEYS.fsWatchEventCount, 0);
  await stateProxy.set(STATE_KEYS.fsWatchLastEvent, null);
  await stateProxy.set(STATE_KEYS.logsFsWatch, []);
  return { ok: true };
});

// ───────────────────────────────────────────────────────────────────────────
// Activate.
// ───────────────────────────────────────────────────────────────────────────
void (async () => {
  try {
    await workerExtension.activate();
  } catch (err: unknown) {
    log.error(`[${extensionId}] worker activate failed: ${describe(err)}`);
  }
})();

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

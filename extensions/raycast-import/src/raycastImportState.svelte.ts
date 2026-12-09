import type {
  IRaycastImportService,
  RaycastImportBundle,
  RaycastImportSelection,
  RaycastImportSummary,
} from 'asyar-sdk/contracts';

export type ImportPhase = 'pick' | 'password' | 'preview' | 'importing' | 'done' | 'error';

let serviceRef: IRaycastImportService | null = null;

export function setRaycastImportService(service: IRaycastImportService | null): void {
  serviceRef = service;
}

function getService(): IRaycastImportService {
  if (!serviceRef) {
    throw new Error('RaycastImportService is not initialized');
  }
  return serviceRef;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return String(error);
}

/**
 * Wizard state for the Import from Raycast view:
 *
 *   pick --parse--> preview --runImport--> importing --> done
 *     |                ^  ^                      |
 *     |                |  +---- backToPreview ---+
 *     +-> password ----+                    (throws) --> error
 */
export class RaycastImportState {
  phase = $state<ImportPhase>('pick');
  filePath = $state<string | null>(null);
  password = $state('');
  passwordError = $state(false);
  parsing = $state(false);
  bundle = $state<RaycastImportBundle | null>(null);
  selection = $state<RaycastImportSelection>({
    snippets: true,
    portals: true,
    shortcuts: true,
    aliases: true,
  });
  summary = $state<RaycastImportSummary | null>(null);
  parseError = $state<string | null>(null);
  errorMessage = $state<string | null>(null);

  constructor(private readonly resolveService: () => IRaycastImportService = getService) {}

  reset(): void {
    this.phase = 'pick';
    this.filePath = null;
    this.password = '';
    this.passwordError = false;
    this.parsing = false;
    this.bundle = null;
    this.selection = { snippets: true, portals: true, shortcuts: true, aliases: true };
    this.summary = null;
    this.parseError = null;
    this.errorMessage = null;
  }

  async pickAndChooseFile(): Promise<void> {
    const selected = await this.resolveService().pickExportFile();
    if (typeof selected === 'string' && selected.length > 0) {
      await this.chooseFile(selected);
    }
  }

  async chooseFile(path: string): Promise<void> {
    this.filePath = path;
    this.password = '';
    this.passwordError = false;
    this.parseError = null;
    await this.#parse(undefined);
  }

  async submitPassword(): Promise<void> {
    if (!this.password) return;
    await this.#parse(this.password);
  }

  async #parse(password: string | undefined): Promise<void> {
    if (!this.filePath) return;
    this.parsing = true;
    this.parseError = null;
    try {
      const outcome = await this.resolveService().parse(this.filePath, password);
      switch (outcome.status) {
        case 'ok':
          this.bundle = outcome.bundle;
          this.phase = 'preview';
          break;
        case 'passwordRequired':
          this.phase = 'password';
          this.passwordError = false;
          break;
        case 'wrongPassword':
          this.phase = 'password';
          this.passwordError = true;
          break;
      }
    } catch (e) {
      this.phase = 'pick';
      this.bundle = null;
      this.parseError = extractErrorMessage(e);
    } finally {
      this.parsing = false;
    }
  }

  async runImport(): Promise<void> {
    if (!this.bundle) return;
    this.phase = 'importing';
    try {
      // Unwrap Svelte 5 $state proxies before crossing postMessage (structuredClone).
      const plainBundle = JSON.parse(JSON.stringify(this.bundle)) as RaycastImportBundle;
      const plainSelection = JSON.parse(JSON.stringify(this.selection)) as RaycastImportSelection;
      this.summary = await this.resolveService().apply(plainBundle, plainSelection);
      this.phase = 'done';
    } catch (e) {
      this.errorMessage = String(e);
      this.phase = 'error';
    }
  }

  /** Recover from an import failure without re-parsing the file. */
  backToPreview(): void {
    this.errorMessage = null;
    this.phase = 'preview';
  }
}

export const raycastImportState = new RaycastImportState();

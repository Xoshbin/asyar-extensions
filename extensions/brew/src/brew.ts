import type { IShellService } from 'asyar-sdk/contracts';

export type PackageKind = 'formula' | 'cask';

export interface BrewPackage {
  name: string;
  displayName: string;
  fullName: string;
  kind: PackageKind;
  desc: string;
  homepage: string;
  license?: string;
  version: string;
  head?: string;
  bottled?: boolean;
  autoUpdates?: boolean;
  macosRequirement?: string;
  installed: boolean;
  installedVersion?: string;
  pinned: boolean;
  outdated: boolean;
  dependencies: string[];
  caveats?: string;
  tap?: string;
}

export interface OutdatedPackage {
  name: string;
  kind: PackageKind;
  installedVersions: string[];
  currentVersion: string;
  pinned: boolean;
}

export interface BrewCatalog {
  formulae: string[];
  casks: string[];
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const DEFAULT_BREW_PATHS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew', 'brew'];

/**
 * Run a brew subcommand via Asyar's IShellService.
 */
export function execBrew(
  shell: IShellService,
  brewBin: string,
  args: string[],
  options?: {
    background?: boolean;
    onOutput?: (line: string, stream: 'stdout' | 'stderr') => void;
  },
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const handle = shell.spawn({
      program: brewBin,
      args,
      background: options?.background ?? true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    handle.onChunk((chunk) => {
      const text = chunk.data.endsWith('\n') ? chunk.data : `${chunk.data}\n`;
      if (chunk.stream === 'stdout') {
        stdout += text;
      } else {
        stderr += text;
      }
      if (options?.onOutput) {
        const lines = chunk.data.split(/\r?\n/).filter((l) => l.length > 0);
        for (const line of lines) {
          options.onOutput(line, chunk.stream);
        }
      }
    });

    handle.onDone((exitCode) => {
      if (settled) return;
      settled = true;
      resolve({
        exitCode: exitCode ?? 0,
        stdout,
        stderr,
      });
    });

    handle.onError((err) => {
      if (settled) return;
      settled = true;
      reject(new Error(`${err.code}: ${err.message}`));
    });
  });
}

/**
 * Resolve the Homebrew binary path, preferring user preference, then Apple Silicon, Intel, and PATH.
 */
export async function resolveBrewBinary(
  shell: IShellService,
  preferredPath?: string,
): Promise<string> {
  const candidates = preferredPath?.trim()
    ? [preferredPath.trim(), ...DEFAULT_BREW_PATHS]
    : DEFAULT_BREW_PATHS;

  for (const bin of candidates) {
    try {
      const res = await execBrew(shell, bin, ['--version'], { background: true });
      if (res.exitCode === 0) {
        return bin;
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error(
    'Homebrew (brew) was not found. Install Homebrew or set its path in extension preferences.',
  );
}

interface RawFormula {
  name: string;
  full_name?: string;
  tap?: string;
  desc?: string;
  license?: string;
  homepage?: string;
  versions?: { stable?: string; head?: string | null; bottle?: boolean };
  installed?: Array<{ version?: string }>;
  pinned?: boolean;
  outdated?: boolean;
  dependencies?: string[];
  caveats?: string | null;
}

interface RawCask {
  token: string;
  full_token?: string;
  tap?: string;
  name?: string[];
  desc?: string;
  homepage?: string;
  version?: string;
  auto_updates?: boolean;
  installed?: string | null;
  pinned?: boolean;
  outdated?: boolean;
  depends_on?: {
    macos?: Record<string, string[]>;
    formula?: string[];
    cask?: string[];
  };
  caveats?: string | null;
}

interface RawInfoResponse {
  formulae?: RawFormula[];
  casks?: RawCask[];
}

function formatMacosRequirement(macos?: Record<string, string[]>): string | undefined {
  if (!macos) return undefined;
  const parts: string[] = [];
  for (const [op, versions] of Object.entries(macos)) {
    if (Array.isArray(versions) && versions.length > 0) {
      parts.push(`${op} ${versions.join(', ')}`);
    }
  }
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function normalizeFormula(f: RawFormula): BrewPackage {
  const installedVersion = f.installed?.[0]?.version;
  return {
    name: f.name,
    displayName: f.name,
    fullName: f.full_name ?? f.name,
    kind: 'formula',
    desc: f.desc ?? '',
    homepage: f.homepage ?? '',
    license: f.license ?? undefined,
    version: f.versions?.stable ?? installedVersion ?? 'unknown',
    head: f.versions?.head ?? undefined,
    bottled: Boolean(f.versions?.bottle),
    installed: (f.installed?.length ?? 0) > 0,
    installedVersion,
    pinned: Boolean(f.pinned),
    outdated: Boolean(f.outdated),
    dependencies: f.dependencies ?? [],
    caveats: f.caveats ?? undefined,
    tap: f.tap,
  };
}

function normalizeCask(c: RawCask): BrewPackage {
  const title = c.name?.[0]?.trim() || c.token;
  const displayName = c.name?.[0] ? `${c.token} (${c.name[0]})` : c.token;
  const deps = [...(c.depends_on?.formula ?? []), ...(c.depends_on?.cask ?? [])];
  return {
    name: c.token,
    displayName: title,
    fullName: displayName,
    kind: 'cask',
    desc: c.desc ?? '',
    homepage: c.homepage ?? '',
    version: c.version ?? 'latest',
    autoUpdates: Boolean(c.auto_updates),
    macosRequirement: formatMacosRequirement(c.depends_on?.macos),
    installed: Boolean(c.installed),
    installedVersion: c.installed ?? undefined,
    pinned: Boolean(c.pinned),
    outdated: Boolean(c.outdated),
    dependencies: deps,
    caveats: c.caveats ?? undefined,
    tap: c.tap,
  };
}

export function parseInfoJson(stdout: string): BrewPackage[] {
  const parsed = JSON.parse(stdout) as RawInfoResponse;
  const formulae = (parsed.formulae ?? []).map(normalizeFormula);
  const casks = (parsed.casks ?? []).map(normalizeCask);
  return [...formulae, ...casks];
}

/**
 * Parse package names from `brew search --formulae` or `brew search --casks` output.
 */
export function parseSearchOutput(stdout: string): string[] {
  const names: string[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('==>')) continue;

    // Strip status annotations like "✔" or "(deprecated)" and keep valid package names
    const cleaned = line
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/✔/g, '')
      .trim();
    for (const token of cleaned.split(/\s+/)) {
      if (!token || !/^[a-zA-Z0-9@._+/-]+$/.test(token)) continue;
      names.push(token);
    }
  }
  return names;
}

function createFallbackPackage(name: string, kind: PackageKind): BrewPackage {
  return {
    name,
    displayName: name,
    fullName: name,
    kind,
    desc: '',
    homepage: '',
    version: '',
    installed: false,
    pinned: false,
    outdated: false,
    dependencies: [],
  };
}

async function enrichPackagesByKind(
  shell: IShellService,
  brewBin: string,
  names: string[],
  kind: PackageKind,
): Promise<BrewPackage[]> {
  if (names.length === 0) return [];
  const flag = kind === 'cask' ? '--casks' : '--formulae';
  const infoRes = await execBrew(shell, brewBin, ['info', '--json=v2', flag, ...names], {
    background: true,
  });
  if (infoRes.exitCode === 0 && infoRes.stdout.trim()) {
    try {
      return parseInfoJson(infoRes.stdout);
    } catch {
      // Fallback below
    }
  }
  return names.map((name) => createFallbackPackage(name, kind));
}

function isDirectNameMatch(name: string, query: string): boolean {
  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  if (lowerName.includes(lowerQuery)) return true;
  const hyphenated = lowerQuery.replace(/\s+/g, '-');
  if (lowerName.includes(hyphenated)) return true;
  const tokens = lowerQuery.split(/\s+/).filter(Boolean);
  return tokens.length > 1 && tokens.every((t) => lowerName.includes(t));
}

function nameMatchRank(name: string, query: string): number {
  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const hyphenated = lowerQuery.replace(/\s+/g, '-');
  if (lowerName === lowerQuery || lowerName === hyphenated) return 0;
  if (lowerName.startsWith(lowerQuery) || lowerName.startsWith(hyphenated)) return 1;
  if (isDirectNameMatch(name, query)) return 2;
  return 3;
}

/**
 * Load all available formula and cask names via `brew formulae` and `brew casks`.
 * Unlike `brew search`, these commands always exit 0 and complete in ~30ms.
 */
export async function loadBrewCatalog(shell: IShellService, brewBin: string): Promise<BrewCatalog> {
  const [formulaRes, caskRes] = await Promise.all([
    execBrew(shell, brewBin, ['formulae'], { background: true }),
    execBrew(shell, brewBin, ['casks'], { background: true }),
  ]);

  return {
    formulae: formulaRes.exitCode === 0 ? parseSearchOutput(formulaRes.stdout) : [],
    casks: caskRes.exitCode === 0 ? parseSearchOutput(caskRes.stdout) : [],
  };
}

/**
 * Filter formula and cask catalog names by direct substring/token match and
 * rank exact and prefix matches ahead of other substring matches.
 */
export function matchCatalogNames(
  formulaNames: string[],
  caskNames: string[],
  query: string,
): { formulaNames: string[]; caskNames: string[] } {
  const sortFn = (a: string, b: string) => nameMatchRank(a, query) - nameMatchRank(b, query);

  return {
    formulaNames: formulaNames.filter((n) => isDirectNameMatch(n, query)).sort(sortFn),
    caskNames: caskNames.filter((n) => isDirectNameMatch(n, query)).sort(sortFn),
  };
}

/**
 * Search Homebrew formulae and/or casks against the local Homebrew catalog
 * (`brew formulae` / `brew casks`) and enrich top matches with `brew info --json=v2`.
 *
 * Avoids `brew search`, which exits with code 1 when a kind has no matches
 * (triggering failed-run notifications in Asyar) and omits section headers
 * when stdout is not a TTY.
 */
export async function searchPackages(
  shell: IShellService,
  brewBin: string,
  query: string,
  kind: 'all' | PackageKind = 'all',
  catalog?: BrewCatalog,
): Promise<BrewPackage[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const index = catalog ?? (await loadBrewCatalog(shell, brewBin));
  const candidateFormulae = kind === 'all' || kind === 'formula' ? index.formulae : [];
  const candidateCasks = kind === 'all' || kind === 'cask' ? index.casks : [];

  const { formulaNames, caskNames } = matchCatalogNames(candidateFormulae, candidateCasks, trimmed);

  const MAX_ENRICH = 25;
  const topFormulae = formulaNames.slice(0, MAX_ENRICH);
  const topCasks = caskNames.slice(0, MAX_ENRICH);

  const [enrichedFormulae, enrichedCasks] = await Promise.all([
    enrichPackagesByKind(shell, brewBin, topFormulae, 'formula'),
    enrichPackagesByKind(shell, brewBin, topCasks, 'cask'),
  ]);

  const sortPackages = (a: BrewPackage, b: BrewPackage) =>
    nameMatchRank(a.name, trimmed) - nameMatchRank(b.name, trimmed);

  return [...enrichedFormulae.sort(sortPackages), ...enrichedCasks.sort(sortPackages)];
}

/**
 * List all currently installed Homebrew formulae and casks.
 */
export async function getInstalledPackages(
  shell: IShellService,
  brewBin: string,
): Promise<BrewPackage[]> {
  const res = await execBrew(shell, brewBin, ['info', '--json=v2', '--installed'], {
    background: true,
  });
  if (res.exitCode !== 0) {
    throw new Error(res.stderr.trim() || 'Failed to list installed Homebrew packages.');
  }
  if (!res.stdout.trim()) return [];
  return parseInfoJson(res.stdout);
}

interface RawOutdatedResponse {
  formulae?: Array<{
    name: string;
    installed_versions?: string[];
    current_version?: string;
    pinned?: boolean;
  }>;
  casks?: Array<{
    name: string;
    installed_versions?: string[];
    current_version?: string;
  }>;
}

/**
 * List all outdated Homebrew formulae and casks.
 */
export async function getOutdatedPackages(
  shell: IShellService,
  brewBin: string,
): Promise<OutdatedPackage[]> {
  const res = await execBrew(shell, brewBin, ['outdated', '--json=v2'], {
    background: true,
  });
  if (res.exitCode !== 0) {
    throw new Error(res.stderr.trim() || 'Failed to check outdated Homebrew packages.');
  }
  if (!res.stdout.trim()) return [];

  const parsed = JSON.parse(res.stdout) as RawOutdatedResponse;
  const formulae: OutdatedPackage[] = (parsed.formulae ?? []).map((f) => ({
    name: f.name,
    kind: 'formula',
    installedVersions: f.installed_versions ?? [],
    currentVersion: f.current_version ?? 'latest',
    pinned: Boolean(f.pinned),
  }));
  const casks: OutdatedPackage[] = (parsed.casks ?? []).map((c) => ({
    name: c.name,
    kind: 'cask',
    installedVersions: c.installed_versions ?? [],
    currentVersion: c.current_version ?? 'latest',
    pinned: false,
  }));

  return [...formulae, ...casks];
}

export async function installPackage(
  shell: IShellService,
  brewBin: string,
  name: string,
  kind: PackageKind,
  onOutput?: (line: string) => void,
): Promise<ExecResult> {
  const args = ['install', ...(kind === 'cask' ? ['--cask'] : []), name];
  return execBrew(shell, brewBin, args, {
    background: true,
    onOutput: onOutput ? (line) => onOutput(line) : undefined,
  });
}

export async function uninstallPackage(
  shell: IShellService,
  brewBin: string,
  name: string,
  kind: PackageKind,
  onOutput?: (line: string) => void,
): Promise<ExecResult> {
  const args = ['uninstall', ...(kind === 'cask' ? ['--cask'] : []), name];
  return execBrew(shell, brewBin, args, {
    background: true,
    onOutput: onOutput ? (line) => onOutput(line) : undefined,
  });
}

export async function upgradePackages(
  shell: IShellService,
  brewBin: string,
  names?: string[],
  onOutput?: (line: string) => void,
): Promise<ExecResult> {
  const args = names && names.length > 0 ? ['upgrade', ...names] : ['upgrade'];
  return execBrew(shell, brewBin, args, {
    background: true,
    onOutput: onOutput ? (line) => onOutput(line) : undefined,
  });
}

export function getFormulaeUrl(name: string, kind: PackageKind): string {
  const segment = kind === 'cask' ? 'cask' : 'formula';
  return `https://formulae.brew.sh/${segment}/${encodeURIComponent(name)}`;
}

export async function pinPackage(
  shell: IShellService,
  brewBin: string,
  name: string,
  pin: boolean,
): Promise<ExecResult> {
  return execBrew(shell, brewBin, [pin ? 'pin' : 'unpin', name], {
    background: true,
  });
}

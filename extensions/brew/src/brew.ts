import type { IShellService } from 'asyar-sdk/contracts';

export type PackageKind = 'formula' | 'cask';

export interface BrewPackage {
  name: string;
  fullName: string;
  kind: PackageKind;
  desc: string;
  homepage: string;
  license?: string;
  version: string;
  head?: string;
  bottled?: boolean;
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
  installed?: string | null;
  outdated?: boolean;
  caveats?: string | null;
}

interface RawInfoResponse {
  formulae?: RawFormula[];
  casks?: RawCask[];
}

function normalizeFormula(f: RawFormula): BrewPackage {
  const installedVersion = f.installed?.[0]?.version;
  return {
    name: f.name,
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
  const displayName = c.name?.[0] ? `${c.token} (${c.name[0]})` : c.token;
  return {
    name: c.token,
    fullName: displayName,
    kind: 'cask',
    desc: c.desc ?? '',
    homepage: c.homepage ?? '',
    version: c.version ?? 'latest',
    installed: Boolean(c.installed),
    installedVersion: c.installed ?? undefined,
    pinned: false,
    outdated: Boolean(c.outdated),
    dependencies: [],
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
 * Search Homebrew formulae and/or casks and enrich top matches with `brew info --json=v2`.
 */
export async function searchPackages(
  shell: IShellService,
  brewBin: string,
  query: string,
  kind: 'all' | PackageKind = 'all',
): Promise<BrewPackage[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const args = ['search'];
  if (kind === 'formula') args.push('--formulae');
  if (kind === 'cask') args.push('--casks');
  args.push(trimmed);

  const res = await execBrew(shell, brewBin, args, { background: true });
  if (res.exitCode !== 0 && !res.stdout.trim()) {
    return [];
  }

  const formulaNames: string[] = [];
  const caskNames: string[] = [];
  let currentSection: PackageKind = kind === 'cask' ? 'cask' : 'formula';

  for (const rawLine of res.stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('==> Formulae')) {
      currentSection = 'formula';
      continue;
    }
    if (line.startsWith('==> Casks')) {
      currentSection = 'cask';
      continue;
    }
    if (line.startsWith('==>')) continue;

    // Strip status annotations like "✔" or "(deprecated)" and keep valid package names
    const cleaned = line
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/✔/g, '')
      .trim();
    for (const token of cleaned.split(/\s+/)) {
      if (!token || !/^[a-zA-Z0-9@._+/-]+$/.test(token)) continue;
      if (currentSection === 'cask') {
        caskNames.push(token);
      } else {
        formulaNames.push(token);
      }
    }
  }

  const MAX_ENRICH = 25;
  const topFormulae = formulaNames.slice(0, MAX_ENRICH);
  const remainingSlots = Math.max(0, MAX_ENRICH - topFormulae.length);
  const topCasks = caskNames.slice(0, remainingSlots || (kind === 'cask' ? MAX_ENRICH : 0));

  const enriched: BrewPackage[] = [];

  if (topFormulae.length > 0) {
    const infoRes = await execBrew(
      shell,
      brewBin,
      ['info', '--json=v2', '--formulae', ...topFormulae],
      { background: true },
    );
    if (infoRes.exitCode === 0 && infoRes.stdout.trim()) {
      try {
        enriched.push(...parseInfoJson(infoRes.stdout));
      } catch {
        // Fallback below
      }
    }
  }

  if (topCasks.length > 0) {
    const infoRes = await execBrew(shell, brewBin, ['info', '--json=v2', '--casks', ...topCasks], {
      background: true,
    });
    if (infoRes.exitCode === 0 && infoRes.stdout.trim()) {
      try {
        enriched.push(...parseInfoJson(infoRes.stdout));
      } catch {
        // Fallback below
      }
    }
  }

  if (enriched.length > 0) {
    return enriched;
  }

  // Fallback to basic names if `brew info` failed
  return [
    ...topFormulae.map((name) => ({
      name,
      fullName: name,
      kind: 'formula' as const,
      desc: '',
      homepage: '',
      version: '',
      installed: false,
      pinned: false,
      outdated: false,
      dependencies: [],
    })),
    ...topCasks.map((name) => ({
      name,
      fullName: name,
      kind: 'cask' as const,
      desc: '',
      homepage: '',
      version: '',
      installed: false,
      pinned: false,
      outdated: false,
      dependencies: [],
    })),
  ];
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

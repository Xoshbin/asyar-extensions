import type { IShellService } from 'asyar-sdk/contracts';
import { describe, expect, it } from 'vitest';
import {
  getFormulaeUrl,
  matchCatalogNames,
  parseInfoJson,
  parseSearchOutput,
  searchPackages,
} from './brew';
import { MemoryLocalCache } from './cache';

type SpawnOptions = Parameters<IShellService['spawn']>[0];
type SpawnHandle = ReturnType<IShellService['spawn']>;

function createMockShell(
  responder: (args: string[]) => { exitCode: number; stdout: string; stderr?: string },
): IShellService {
  return {
    spawn(options: SpawnOptions): SpawnHandle {
      const result = responder(options.args ?? []);
      let chunkCb: ((chunk: { stream: 'stdout' | 'stderr'; data: string }) => void) | undefined;
      let doneCb: ((exitCode: number | null) => void) | undefined;

      queueMicrotask(() => {
        if (result.stdout && chunkCb) {
          chunkCb({ stream: 'stdout', data: result.stdout });
        }
        if (result.stderr && chunkCb) {
          chunkCb({ stream: 'stderr', data: result.stderr });
        }
        doneCb?.(result.exitCode);
      });

      return {
        onChunk(cb: (chunk: { stream: 'stdout' | 'stderr'; data: string }) => void) {
          chunkCb = cb;
        },
        onDone(cb: (exitCode: number | null) => void) {
          doneCb = cb;
        },
        onError() {},
        kill: async () => {},
      } as unknown as SpawnHandle;
    },
  } as unknown as IShellService;
}

describe('brew helpers', () => {
  it('parses formulae and casks from brew info --json=v2', () => {
    const raw = JSON.stringify({
      formulae: [
        {
          name: 'ffmpeg',
          full_name: 'ffmpeg',
          tap: 'homebrew/core',
          desc: 'Play, record, convert, and stream audio and video',
          license: 'GPL-3.0-or-later',
          homepage: 'https://ffmpeg.org/',
          versions: { stable: '9.1', head: 'HEAD', bottle: true },
          installed: [{ version: '9.1' }],
          pinned: false,
          outdated: false,
          dependencies: ['dav1d', 'lame'],
          caveats: null,
        },
      ],
      casks: [
        {
          token: 'markpad',
          name: ['Markpad'],
          tap: 'homebrew/cask',
          desc: 'Markdown viewer and editor',
          homepage: 'https://markpad.dev/',
          version: '2.9.4',
          auto_updates: true,
          installed: '2.9.4',
          outdated: false,
          depends_on: { macos: { '>=': ['13'] } },
          caveats: null,
        },
      ],
    });

    const packages = parseInfoJson(raw);
    expect(packages).toHaveLength(2);

    expect(packages[0]).toMatchObject({
      name: 'ffmpeg',
      displayName: 'ffmpeg',
      kind: 'formula',
      license: 'GPL-3.0-or-later',
      version: '9.1',
      head: 'HEAD',
      bottled: true,
      installed: true,
      installedVersion: '9.1',
      dependencies: ['dav1d', 'lame'],
    });

    expect(packages[1]).toMatchObject({
      name: 'markpad',
      displayName: 'Markpad',
      fullName: 'markpad (Markpad)',
      kind: 'cask',
      desc: 'Markdown viewer and editor',
      homepage: 'https://markpad.dev/',
      tap: 'homebrew/cask',
      version: '2.9.4',
      autoUpdates: true,
      macosRequirement: '>= 13',
      installed: true,
      installedVersion: '2.9.4',
    });
  });

  it('parses non-TTY brew search output lines', () => {
    expect(parseSearchOutput('marked\n')).toEqual(['marked']);
    expect(parseSearchOutput('marked-app\nmarkpad ✔\nold-pkg (deprecated)\n')).toEqual([
      'marked-app',
      'markpad',
      'old-pkg',
    ]);
  });

  it('searches via brew formulae/casks catalog without invoking brew search (avoiding exit code 1)', async () => {
    const calls: string[][] = [];
    const shell = createMockShell((args) => {
      calls.push(args);
      if (args[0] === 'formulae') {
        return { exitCode: 0, stdout: 'ffmpeg\nffmpeg@7\nmarked\n' };
      }
      if (args[0] === 'casks') {
        return { exitCode: 0, stdout: 'marked-app\nmarkpad\n' };
      }
      if (args[0] === 'info' && args[2] === '--formulae') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            formulae: [
              {
                name: 'ffmpeg',
                tap: 'homebrew/core',
                desc: 'Play, record, convert, and stream audio and video',
                homepage: 'https://ffmpeg.org/',
                versions: { stable: '9.1_1', bottle: true },
                installed: [{ version: '9.1_1' }],
              },
              {
                name: 'ffmpeg@7',
                tap: 'homebrew/core',
                desc: 'Play, record, convert, and stream audio and video',
                homepage: 'https://ffmpeg.org/',
                versions: { stable: '7.1', bottle: true },
                installed: [],
              },
            ],
            casks: [],
          }),
        };
      }
      if (args[0] === 'info' && args[2] === '--casks') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            formulae: [],
            casks: [
              {
                token: 'markpad',
                name: ['Markpad'],
                tap: 'homebrew/cask',
                desc: 'Markdown viewer and editor',
                homepage: 'https://markpad.dev/',
                version: '2.9.4',
                auto_updates: true,
                installed: '2.9.4',
              },
            ],
          }),
        };
      }
      return { exitCode: 1, stdout: '' };
    });

    const markpadResults = await searchPackages(shell, '/opt/homebrew/bin/brew', 'markpad', 'all');
    expect(calls).toContainEqual(['formulae']);
    expect(calls).toContainEqual(['casks']);
    expect(calls).toContainEqual(['info', '--json=v2', '--casks', 'markpad']);
    expect(calls.some((c) => c[0] === 'search')).toBe(false);
    expect(calls.some((c) => c[0] === 'info' && c[2] === '--formulae')).toBe(false);
    expect(markpadResults).toHaveLength(1);
    expect(markpadResults[0]).toMatchObject({
      name: 'markpad',
      displayName: 'Markpad',
      kind: 'cask',
      installed: true,
    });

    // Searching a formula-only package skips `--casks` enrichment completely
    calls.length = 0;
    const ffmpegResults = await searchPackages(shell, '/opt/homebrew/bin/brew', 'ffmpeg', 'all', {
      formulae: ['ffmpeg', 'ffmpeg@7', 'marked'],
      casks: ['marked-app', 'markpad'],
    });
    expect(calls).toEqual([['info', '--json=v2', '--formulae', 'ffmpeg', 'ffmpeg@7']]);
    expect(ffmpegResults.map((p) => p.name)).toEqual(['ffmpeg', 'ffmpeg@7']);
  });

  it('filters catalog names by direct match and ranks exact matches first', () => {
    expect(matchCatalogNames(['marked'], ['marked-app', 'markpad'], 'markpad')).toEqual({
      formulaNames: [],
      caskNames: ['markpad'],
    });

    // Unmatched query returns empty lists (no subprocesses needed)
    expect(matchCatalogNames(['marked'], ['markpad'], 'zzznonexistent')).toEqual({
      formulaNames: [],
      caskNames: [],
    });

    // Exact match sorted before prefix and substring matches
    expect(matchCatalogNames(['my-git', 'git-lfs', 'git'], [], 'git')).toEqual({
      formulaNames: ['git', 'git-lfs', 'my-git'],
      caskNames: [],
    });
  });

  it('builds formulae.brew.sh URLs for formulae and casks', () => {
    expect(getFormulaeUrl('ffmpeg', 'formula')).toBe('https://formulae.brew.sh/formula/ffmpeg');
    expect(getFormulaeUrl('visual-studio-code', 'cask')).toBe(
      'https://formulae.brew.sh/cask/visual-studio-code',
    );
  });

  it('caches tab data with TTL and supports invalidation', () => {
    const cache = new MemoryLocalCache<string[]>('test:brew:cache', 60_000);
    expect(cache.get(1_000)).toBeNull();

    cache.set(['ffmpeg', 'markpad'], 1_000);
    expect(cache.get(30_000)).toEqual({ data: ['ffmpeg', 'markpad'], stale: false });
    expect(cache.get(61_000)).toEqual({ data: ['ffmpeg', 'markpad'], stale: true });

    cache.invalidate();
    expect(cache.get(62_000)).toBeNull();
  });
});

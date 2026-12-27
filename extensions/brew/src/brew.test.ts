import { describe, expect, it } from 'vitest';
import { getFormulaeUrl, parseInfoJson } from './brew';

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
          token: 'firefox',
          name: ['Mozilla Firefox'],
          tap: 'homebrew/cask',
          desc: 'Web browser',
          homepage: 'https://www.mozilla.org/firefox/',
          version: '134.0',
          installed: null,
          outdated: false,
          caveats: null,
        },
      ],
    });

    const packages = parseInfoJson(raw);
    expect(packages).toHaveLength(2);

    expect(packages[0]).toMatchObject({
      name: 'ffmpeg',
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
      name: 'firefox',
      fullName: 'firefox (Mozilla Firefox)',
      kind: 'cask',
      version: '134.0',
      installed: false,
    });
  });

  it('builds formulae.brew.sh URLs for formulae and casks', () => {
    expect(getFormulaeUrl('ffmpeg', 'formula')).toBe('https://formulae.brew.sh/formula/ffmpeg');
    expect(getFormulaeUrl('visual-studio-code', 'cask')).toBe(
      'https://formulae.brew.sh/cask/visual-studio-code',
    );
  });
});

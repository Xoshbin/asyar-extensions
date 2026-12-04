import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHORTCODE_PATTERN } from 'asyar-sdk/contracts';

describe('shortcode pattern parity', () => {
  it('SDK SHORTCODE_PATTERN regex string matches the Rust regex literal in snippets.rs', () => {
    const SDK_SOURCE = SHORTCODE_PATTERN.source;
    expect(SDK_SOURCE).toBe('^:[a-z0-9_+-]{1,32}:$');

    const snippetsRs = join(
      __dirname,
      '../../../Asyar-Project/asyar-launcher/src-tauri/src/snippets.rs',
    );
    if (existsSync(snippetsRs)) {
      const rust = readFileSync(snippetsRs, 'utf8');
      expect(rust).toContain(`r"${SDK_SOURCE}"`);
    }
  });
});

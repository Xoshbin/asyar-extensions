import { describe, expect, it } from 'vitest';
import {
  MAX_PREVIEW_CHARS,
  escapeHtml,
  isContentTruncated,
  renderMarkdown,
  sanitizeHtml,
} from './previewRender';

describe('previewRender', () => {
  it('escapeHtml escapes HTML special characters', () => {
    expect(escapeHtml('<div class="a">&</div>')).toBe('&lt;div class="a"&gt;&amp;&lt;/div&gt;');
  });

  it('sanitizeHtml strips script, style, event handlers, and javascript URLs', () => {
    const dirty =
      '<p onclick="alert(1)">Hello</p><script>evil()</script><style>body{}</style>' +
      '<a href="javascript:alert(2)" title="ok">bad</a><a href="https://asyar.app">good</a>';
    const clean = sanitizeHtml(dirty);
    expect(clean).toContain('<p>Hello</p>');
    expect(clean).not.toContain('script');
    expect(clean).not.toContain('style');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('href="https://asyar.app"');
  });

  it('sanitizeHtml truncates content beyond MAX_PREVIEW_CHARS', () => {
    const long = 'a'.repeat(MAX_PREVIEW_CHARS + 500);
    expect(isContentTruncated(long)).toBe(true);
    expect(sanitizeHtml(long).length).toBe(MAX_PREVIEW_CHARS);
  });

  it('renderMarkdown renders headings, links, and fenced code blocks with copy buttons', () => {
    const md = '# Title\n\n```ts\nconst x = 1;\n```';
    const html = renderMarkdown(md);
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('class="md-code-block"');
    expect(html).toContain('class="md-copy-btn"');
    expect(html).toContain('data-code="const%20x%20%3D%201%3B"');
    expect(html).toContain('const x = 1;');
  });

  it('renderMarkdown strips unsafe scripts from markdown', () => {
    const html = renderMarkdown('Hello <script>alert(1)</script> world');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Hello');
    expect(html).toContain('world');
  });
});

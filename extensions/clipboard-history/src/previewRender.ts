import { marked } from 'marked';

export const MAX_PREVIEW_CHARS = 50_000;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function isContentTruncated(content: string): boolean {
  return content.length > MAX_PREVIEW_CHARS;
}

/**
 * Strip `<script>`, `<style>`, `on*` event attributes, and `javascript:` URLs
 * from clipboard HTML or rendered markdown so it can be safely mounted via `{@html}`.
 */
export function sanitizeHtml(html: string): string {
  const raw = html.length > MAX_PREVIEW_CHARS ? html.substring(0, MAX_PREVIEW_CHARS) : html;
  if (!raw) return '';

  let out = '';
  let i = 0;
  const len = raw.length;

  while (i < len) {
    const lower = raw.slice(i, i + 8).toLowerCase();
    if (lower.startsWith('<script')) {
      const endIdx = raw.toLowerCase().indexOf('</' + 'script', i);
      if (endIdx === -1) break;
      const closeIdx = raw.indexOf('>', endIdx);
      if (closeIdx === -1) break;
      i = closeIdx + 1;
      continue;
    }
    if (lower.startsWith('<style')) {
      const endIdx = raw.toLowerCase().indexOf('</' + 'style', i);
      if (endIdx === -1) break;
      const closeIdx = raw.indexOf('>', endIdx);
      if (closeIdx === -1) break;
      i = closeIdx + 1;
      continue;
    }

    if (raw[i] === '<') {
      const tagEnd = raw.indexOf('>', i);
      if (tagEnd === -1) {
        out += raw.slice(i);
        break;
      }
      const tagContent = raw.slice(i, tagEnd + 1);
      let cleanTag = '';
      const spaceIdx = tagContent.search(/[\s>]/);
      const tagName = spaceIdx === -1 ? tagContent : tagContent.slice(0, spaceIdx);
      cleanTag += tagName;

      let j = tagName.length;
      while (j < tagContent.length) {
        const c = tagContent[j];
        if (c === '>') {
          cleanTag += '>';
          break;
        }
        if (/\s/.test(c)) {
          cleanTag += c;
          j++;
          continue;
        }
        const attrNameStart = j;
        while (j < tagContent.length && !/[\s=>]/.test(tagContent[j])) {
          j++;
        }
        const attrName = tagContent.slice(attrNameStart, j);
        let attrValue = '';
        while (j < tagContent.length && /\s/.test(tagContent[j])) {
          j++;
        }
        if (tagContent[j] === '=') {
          j++;
          while (j < tagContent.length && /\s/.test(tagContent[j])) {
            j++;
          }
          if (tagContent[j] === '"' || tagContent[j] === "'") {
            const quote = tagContent[j];
            j++;
            const valStart = j;
            while (j < tagContent.length && tagContent[j] !== quote) {
              j++;
            }
            attrValue = quote + tagContent.slice(valStart, j) + quote;
            if (j < tagContent.length) j++;
          } else {
            const valStart = j;
            while (j < tagContent.length && !/[\s>]/.test(tagContent[j])) {
              j++;
            }
            attrValue = tagContent.slice(valStart, j);
          }
        }

        const attrLower = attrName.toLowerCase();
        const isDangerous =
          attrLower.startsWith('on') ||
          ((attrLower === 'href' || attrLower === 'src') &&
            attrValue.toLowerCase().includes('javascript:'));

        if (!isDangerous) {
          cleanTag += attrName + (attrValue ? '=' + attrValue : '');
        } else if (cleanTag.endsWith(' ')) {
          cleanTag = cleanTag.slice(0, -1);
        }
      }

      out += cleanTag;
      i = tagEnd + 1;
    } else {
      out += raw[i];
      i++;
    }
  }

  return out;
}

const mdRenderer = new marked.Renderer();
mdRenderer.code = function (token) {
  const lang = token.lang ?? '';
  const code = token.text ?? '';
  const langLabel = lang ? `<span class="md-code-lang">${escapeHtml(lang)}</span>` : '';
  return (
    `<div class="md-code-block">` +
    `<div class="md-code-header">${langLabel}<button type="button" class="md-copy-btn" data-code="${encodeURIComponent(code)}">Copy</button></div>` +
    `<pre><code class="language-${escapeHtml(lang)}">${escapeHtml(code)}</code></pre>` +
    `</div>`
  );
};

/**
 * Render markdown text (truncated at `MAX_PREVIEW_CHARS`) into sanitized HTML.
 */
export function renderMarkdown(text: string): string {
  const input = text.length > MAX_PREVIEW_CHARS ? text.substring(0, MAX_PREVIEW_CHARS) : text;
  if (!input) return '';
  const html = marked.parse(input, {
    async: false,
    breaks: true,
    renderer: mdRenderer,
  }) as string;
  return sanitizeHtml(html);
}

/**
 * Delegate handler for `.md-copy-btn` clicks inside rendered markdown previews.
 */
export async function handleMarkdownCopyClick(
  e: MouseEvent,
  copyFn: (code: string) => Promise<boolean | void> | boolean | void,
): Promise<void> {
  if (!(e.target instanceof Element)) return;
  const btn = e.target.closest<HTMLButtonElement>('button.md-copy-btn');
  if (!btn || btn.disabled) return;

  let code: string;
  try {
    code = decodeURIComponent(btn.dataset.code ?? '');
  } catch {
    return;
  }

  btn.disabled = true;
  try {
    const ok = await copyFn(code);
    if (ok === false) {
      btn.disabled = false;
      return;
    }
    btn.textContent = 'Copied';
    setTimeout(() => {
      btn.textContent = 'Copy';
      btn.disabled = false;
    }, 2000);
  } catch {
    btn.disabled = false;
  }
}

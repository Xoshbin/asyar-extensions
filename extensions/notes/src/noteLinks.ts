// Live-editing helpers only. Anything that scans the persisted note corpus —
// backlinks, resolving links across notes — lives in Rust (storage::notes).

const TAG_RE = /(?<![\w#])#([a-zA-Z][\w-]*)/g;
const WIKILINK_RE = /\[\[([^[\]\n]+)\]\]/g;

/** Distinct `#tag`s in the live editor buffer, first-seen order, without `#`. */
export function extractTags(body: string): string[] {
  const seen = new Set<string>();
  for (const m of body.matchAll(TAG_RE)) seen.add(m[1]);
  return [...seen];
}

/**
 * Title of the `[[Title]]` reference the cursor sits inside (or just after the
 * closing `]]`), or null. Drives the ⌘Enter "follow link under cursor" key.
 */
export function findWikilinkAtCursor(body: string, cursorPos: number): string | null {
  for (const m of body.matchAll(WIKILINK_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (cursorPos >= start && cursorPos <= end) return m[1].trim();
  }
  return null;
}

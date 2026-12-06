import type { INetworkService } from 'asyar-sdk/contracts';
import { sanitizeHtml } from 'asyar-sdk/preview';

const cache = new Map<string, { html: string; timestamp: number }>();
const rawCache = new Map<string, { html: string; timestamp: number }>();
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes

const CONTENT_SELECTORS = [
  'article',
  "[role='main']",
  'main',
  '.article-content',
  '.post-content',
  '.entry-content',
  '.article-body',
  '.story-body',
  '.markdown-body',
  '#content',
  '#main',
  '.content',
];

const MIN_CONTENT_LENGTH = 300; // below this = SPA shell, not real content

export type RawFetchResult = { status: 'ok'; html: string } | { status: 'error' };

export async function fetchRawHtml(
  url: string,
  network: INetworkService,
  logger?: any,
): Promise<RawFetchResult> {
  const cached = rawCache.get(url);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return { status: 'ok', html: cached.html };
  }

  try {
    const response = await network.fetch(url, {
      method: 'GET',
      headers: { Accept: 'text/html' },
      timeout: 15000,
    });

    if (!response.ok) {
      logger?.warn(`fetchRawHtml: ${response.status} for ${url}`);
      return { status: 'error' };
    }

    const html = injectBase(response.body, url);
    rawCache.set(url, { html, timestamp: Date.now() });
    return { status: 'ok', html };
  } catch (err: any) {
    logger?.error(`fetchRawHtml: error for ${url}: ${err?.message ?? err}`);
    return { status: 'error' };
  }
}

function injectBase(rawHtml: string, pageUrl: string): string {
  let origin: string;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return rawHtml;
  }

  const baseTag = `<base href="${origin}/" target="_blank">`;

  // Replace existing <base> tag or inject after <head>
  if (/<base\b/i.test(rawHtml)) {
    return rawHtml.replace(/<base\b[^>]*>/i, baseTag);
  }
  if (/<head\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/(<head\b[^>]*>)/i, `$1${baseTag}`);
  }
  // No <head> tag — prepend
  return baseTag + rawHtml;
}

export type FetchResult =
  | { status: 'ok'; html: string }
  | { status: 'empty' } // SPA / no extractable content — show URL card
  | { status: 'error' }; // network failure — show URL card + notice

export async function fetchUrlContent(
  url: string,
  network: INetworkService,
  logger?: any,
): Promise<FetchResult> {
  const cached = cache.get(url);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return { status: 'ok', html: cached.html };
  }

  try {
    const response = await network.fetch(url, {
      method: 'GET',
      headers: { Accept: 'text/html' },
      timeout: 15000,
    });

    if (!response.ok) {
      logger?.warn(`fetchUrlContent: ${response.status} for ${url}`);
      return { status: 'error' };
    }

    const html = parsePageHtml(response.body, url);
    if (!html) {
      logger?.debug(`fetchUrlContent: no extractable content for ${url}`);
      return { status: 'empty' };
    }

    cache.set(url, { html, timestamp: Date.now() });
    return { status: 'ok', html };
  } catch (err: any) {
    logger?.error(`fetchUrlContent: error for ${url}: ${err?.message ?? err}`);
    return { status: 'error' };
  }
}

function parsePageHtml(rawHtml: string, baseUrl: string): string | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  let main: Element | null = null;

  for (const sel of CONTENT_SELECTORS) {
    const el = doc.querySelector(sel);
    if (el && (el.textContent?.trim().length ?? 0) > MIN_CONTENT_LENGTH) {
      main = el;
      break;
    }
  }

  // Last resort: stripped body
  if (!main) {
    const body = doc.body;
    body
      .querySelectorAll(
        "nav, header, footer, aside, script, style, noscript, iframe, [class*='nav'], [class*='menu'], [class*='sidebar'], [id*='nav'], [id*='menu'], [id*='sidebar']",
      )
      .forEach((el) => el.remove());
    if ((body.textContent?.trim().length ?? 0) > MIN_CONTENT_LENGTH) {
      main = body;
    }
  }

  if (!main) return null;

  // Clean noise and interactive form controls from within selected content
  main
    .querySelectorAll('script, style, noscript, iframe, input, button, select, textarea, form')
    .forEach((el) => el.remove());

  // Fix relative URLs
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    origin = '';
  }

  main.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (origin && href?.startsWith('/')) a.setAttribute('href', `${origin}${href}`);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
  });

  // Park remote image URLs on `data-remote-image` and remove `src`/`srcset`
  // so EXTENSION_CSP never logs blocked requests; `resolveRemoteImages` fetches
  // them via `network.fetch` as `data:` URLs once mounted.
  main.querySelectorAll('img').forEach((img) => {
    const rawSrc = img.getAttribute('src');
    img.removeAttribute('src');
    img.removeAttribute('srcset');
    if (!rawSrc) {
      img.remove();
      return;
    }
    let resolved = rawSrc;
    try {
      resolved = new URL(rawSrc, baseUrl).href;
    } catch {
      if (origin && rawSrc.startsWith('/')) {
        resolved = `${origin}${rawSrc}`;
      }
    }
    if (resolved.startsWith('data:')) {
      img.setAttribute('src', resolved);
    } else if (/^https?:\/\//i.test(resolved)) {
      img.setAttribute('data-remote-image', resolved);
    } else {
      img.remove();
    }
  });

  const content = sanitizeHtml(main.innerHTML.trim());
  return content.length > MIN_CONTENT_LENGTH ? content : null;
}

const IMAGE_CONCURRENCY = 4;
const MAX_REMOTE_IMAGES = 12;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const imageCache = new Map<string, { dataUrl: string; timestamp: number }>();

function imageMime(headers: Record<string, string> | undefined): string | null {
  const entry = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === 'content-type');
  const mime = entry?.[1]?.split(';')[0].trim().toLowerCase() ?? '';
  return mime.startsWith('image/') ? mime : null;
}

async function fetchImageDataUrl(
  url: string,
  network: INetworkService,
  logger?: any,
): Promise<string | null> {
  const cached = imageCache.get(url);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.dataUrl;
  }

  try {
    const response = await network.fetch(url, {
      method: 'GET',
      headers: { Accept: 'image/*' },
      timeout: 15000,
    });
    if (!response.ok || response.body.length > MAX_IMAGE_BYTES) {
      return null;
    }
    const mime = imageMime(response.headers);
    if (!mime) return null;

    const dataUrl = `data:${mime};base64,${response.body}`;
    if (imageCache.size >= 40) imageCache.clear();
    imageCache.set(url, { dataUrl, timestamp: Date.now() });
    return dataUrl;
  } catch (err: any) {
    logger?.debug?.(`fetchImageDataUrl failed for ${url}: ${err?.message ?? err}`);
    return null;
  }
}

/**
 * Fetch parked `img[data-remote-image]` elements through `network.fetch` into `data:` URLs,
 * replacing any that fail with a compact click-to-open chip (matching `tauri-docs`).
 */
export async function resolveRemoteImages(
  root: HTMLElement,
  network: INetworkService,
  openExternally: (url: string) => void,
  isCancelled: () => boolean,
  logger?: any,
): Promise<void> {
  const queue = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-remote-image]')).slice(
    0,
    MAX_REMOTE_IMAGES,
  );
  if (queue.length === 0) return;

  const worker = async () => {
    for (let img = queue.shift(); img; img = queue.shift()) {
      if (isCancelled()) return;
      const url = img.dataset.remoteImage;
      if (!url) continue;
      const dataUrl = await fetchImageDataUrl(url, network, logger);
      if (isCancelled()) return;
      if (dataUrl) {
        img.src = dataUrl;
        img.removeAttribute('data-remote-image');
      } else {
        const fileName = url.split(/[?#]/)[0].split('/').pop() ?? '';
        const label = img.getAttribute('alt')?.trim() || fileName || 'Image';
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'remote-image-chip';
        chip.textContent = `${label} — open in browser`;
        chip.title = url;
        chip.addEventListener('click', () => openExternally(url));
        img.replaceWith(chip);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(IMAGE_CONCURRENCY, queue.length) }, () => worker()),
  );
}

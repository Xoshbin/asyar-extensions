export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

export interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

export interface CacheLookup<T> {
  data: T;
  stale: boolean;
}

/**
 * Lightweight in-memory + localStorage TTL cache.
 * Falls back gracefully to in-memory only when localStorage is unavailable.
 */
export class MemoryLocalCache<T> {
  private entry: CacheEntry<T> | null = null;

  constructor(
    private readonly storageKey: string,
    private readonly ttlMs: number = DEFAULT_CACHE_TTL_MS,
  ) {}

  get(now: number = Date.now()): CacheLookup<T> | null {
    if (!this.entry) {
      this.entry = this.readStorage();
    }
    if (!this.entry) return null;
    return {
      data: this.entry.data,
      stale: now - this.entry.fetchedAt >= this.ttlMs,
    };
  }

  set(data: T, now: number = Date.now()): void {
    this.entry = { data, fetchedAt: now };
    this.writeStorage(this.entry);
  }

  invalidate(): void {
    this.entry = null;
    this.removeStorage();
  }

  private readStorage(): CacheEntry<T> | null {
    try {
      const raw = globalThis.localStorage?.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CacheEntry<T>>;
      if (typeof parsed.fetchedAt !== 'number' || parsed.data === undefined) {
        return null;
      }
      return { data: parsed.data, fetchedAt: parsed.fetchedAt };
    } catch {
      return null;
    }
  }

  private writeStorage(entry: CacheEntry<T>): void {
    try {
      globalThis.localStorage?.setItem(this.storageKey, JSON.stringify(entry));
    } catch {
      // Ignore storage quota or opaque-origin errors
    }
  }

  private removeStorage(): void {
    try {
      globalThis.localStorage?.removeItem(this.storageKey);
    } catch {
      // Ignore storage errors
    }
  }
}

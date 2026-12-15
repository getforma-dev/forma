/**
 * Forma HTTP - Fetch
 *
 * Typed fetch wrapper with reactive signal integration.
 * Zero dependencies — native browser APIs only.
 */

import { createSignal, internalEffect } from 'forma/reactive';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FetchOptions<T> extends Omit<RequestInit, 'signal'> {
  base?: string;
  params?: Record<string, string>;
  /**
   * Request and response body deadline in milliseconds (default 30000).
   * On timeout, `error()` receives an `Error` named `TimeoutError`.
   * Verified by: src/http/__tests__/fetch.test.ts > "a request that outlives its timeout reports a TimeoutError and stops loading"
   */
  timeout?: number;
  transform?: (data: unknown) => T;
}

export interface FetchResult<T> {
  data: () => T | null;
  error: () => Error | null;
  loading: () => boolean;
  refetch: () => Promise<void>;
  abort: () => void;
}

// ---------------------------------------------------------------------------
// createFetch — reactive fetch with signals
// ---------------------------------------------------------------------------

/**
 * Create a reactive fetch that exposes data/error/loading as signals.
 *
 * If `url` is a signal getter (function), an effect auto-refetches when it
 * changes.
 *
 * ```ts
 * const { data, loading, error, refetch, abort } = createFetch<User[]>('/api/users');
 * ```
 */
export function createFetch<T>(
  url: string | (() => string),
  options?: FetchOptions<T>,
): FetchResult<T> {
  const [data, setData] = createSignal<T | null>(null);
  const [error, setError] = createSignal<Error | null>(null);
  const [loading, setLoading] = createSignal<boolean>(false);

  let cancelCurrent: (() => void) | null = null;

  /** Resolve the URL string, applying base and params. */
  function resolveURL(): string {
    const raw = typeof url === 'function' ? url() : url;
    const base = options?.base || (typeof window !== 'undefined' ? window.location.origin : '');
    const fullURL = new URL(raw, base || undefined);

    if (options?.params) {
      for (const [key, value] of Object.entries(options.params)) {
        fullURL.searchParams.set(key, value);
      }
    }

    return fullURL.toString();
  }

  /** Execute a single fetch request. */
  async function execute(): Promise<void> {
    const controller = new AbortController();
    const { signal } = controller;
    const timeoutMs = options?.timeout ?? 30_000;

    // Race both network waits against cancellation, including when the
    // transport or the response body ignores the signal.
    // Verified by: src/http/__tests__/fetch.test.ts > "the deadline settles refetch even if the transport ignores its signal"
    // Verified by: src/http/__tests__/fetch.test.ts > "the deadline also covers a stalled response body and discards late JSON"
    let finish!: () => void;
    const stopped = new Promise<void>(resolve => { finish = resolve; });
    const cancel = () => {
      clearTimeout(timeoutId);
      finish();
      controller.abort();
    };
    const timeoutId = setTimeout(() => {
      if (signal.aborted) return;
      cancel();
      if (cancelCurrent === cancel) setError(timeoutError(timeoutMs));
    }, timeoutMs);

    const previous = cancelCurrent;
    cancelCurrent = cancel;
    try {
      // The previous request's abort listeners can synchronously call abort or refetch.
      // Verified by: src/http/__tests__/fetch.test.ts > "an abort listener can cancel the replacement before its fetch starts"
      // Verified by: src/http/__tests__/fetch.test.ts > "a nested refetch from an abort listener owns the loading state"
      previous?.();
      if (signal.aborted) return;
      setLoading(true);
      if (signal.aborted) return;
      setError(null);

      const resolvedURL = resolveURL();
      const { base: _base, params: _params, timeout: _timeout, transform, ...fetchInit } =
        options ?? {};
      if (signal.aborted) return;
      const response = await Promise.race([fetch(resolvedURL, { ...fetchInit, signal }), stopped]);
      if (!response || signal.aborted) return;
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const json: unknown = await Promise.race([response.json(), stopped]);
      if (signal.aborted) return;
      const transformed = transform ? transform(json) : (json as T);
      // A transform may itself cancel or replace the request.
      // Verified by: src/http/__tests__/fetch.test.ts > "a transform that refetches cannot publish the old result"
      if (!signal.aborted) setData(transformed);
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      clearTimeout(timeoutId);
      if (cancelCurrent === cancel) {
        cancelCurrent = null;
        setLoading(false);
      }
    }
  }

  // If url is a reactive getter, set up an effect to auto-refetch.
  if (typeof url === 'function') {
    internalEffect(() => {
      // Read the signal so the effect re-runs when it changes
      url();
      void execute();
    });
  } else {
    // Kick off the first request immediately
    void execute();
  }

  return {
    data,
    error,
    loading,
    refetch: execute,
    abort() {
      cancelCurrent?.();
    },
  };
}

function timeoutError(timeoutMs: number): Error {
  const error = new Error(`Request timed out after ${timeoutMs} ms`);
  error.name = 'TimeoutError';
  return error;
}

// ---------------------------------------------------------------------------
// fetchJSON — simple one-shot helper
// ---------------------------------------------------------------------------

/**
 * One-shot fetch that returns parsed JSON.
 *
 * ```ts
 * const users = await fetchJSON<User[]>('/api/users');
 * ```
 */
export async function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }
  return (await response.json()) as T;
}

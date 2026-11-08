import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { isAbortError } from '../api/client.ts';

export type ResourceState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly data: T }
  | { readonly status: 'error'; readonly error: unknown };

export type Resource<T> = ResourceState<T> & {
  /** Loads the same key again (for a Retry button). */
  readonly reload: () => void;
};

const LOADING = { status: 'loading' } as const;

/**
 * Loads data for `key` and keeps only the result of the current request.
 *
 * - A new key (or reload) shows `loading` at once and cancels the previous request.
 * - A response from an earlier request, success or error, is always ignored,
 *   even if cancellation came too late to stop it arriving.
 * - Nothing is cached: every key change fetches again (the API is the source of truth).
 */
export function useApiResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Resource<T> {
  const [reloads, setReloads] = useState(0);
  const [settled, setSettled] = useState<ResourceState<T>>(LOADING);
  const [request, setRequest] = useState({ key, reloads });

  // A new request: reset to loading during render, before anything stale can show.
  if (request.key !== key || request.reloads !== reloads) {
    setRequest({ key, reloads });
    setSettled(LOADING);
  }

  const run = useEffectEvent((signal: AbortSignal) => load(signal));

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    run(controller.signal).then(
      (data) => {
        if (current) {
          setSettled({ status: 'ready', data });
        }
      },
      (error: unknown) => {
        if (current && !isAbortError(error)) {
          setSettled({ status: 'error', error });
        }
      },
    );
    return () => {
      current = false;
      controller.abort();
    };
  }, [key, reloads]);

  const reload = useCallback(() => {
    setReloads((n) => n + 1);
  }, []);

  return { ...settled, reload };
}

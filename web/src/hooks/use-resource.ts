"use client";

import * as React from "react";
import { ApiError } from "@/lib/api";

export interface Resource<T> {
  data: T | undefined;
  error: ApiError | Error | null;
  loading: boolean;
  /** true only on the first load; refreshes keep the previous data visible */
  initial: boolean;
  reload: () => void;
  setData: React.Dispatch<React.SetStateAction<T | undefined>>;
}

/**
 * Minimal data hook.
 *
 * Deliberately not SWR/React Query: this app has one consumer per endpoint, no
 * cross-component cache sharing, and the interesting states (initial vs refresh,
 * typed ApiError, optimistic patching) are three lines each. A cache library
 * would be more code to configure than to replace.
 *
 * `deps` controls refetching, exactly like useEffect.
 */
export function useResource<T>(
  fetcher: () => Promise<T>,
  deps: React.DependencyList,
  options: { enabled?: boolean; pollMs?: number } = {},
): Resource<T> {
  const { enabled = true, pollMs } = options;
  const [data, setData] = React.useState<T | undefined>(undefined);
  const [error, setError] = React.useState<ApiError | Error | null>(null);
  const [loading, setLoading] = React.useState(enabled);
  const [initial, setInitial] = React.useState(true);
  const [nonce, setNonce] = React.useState(0);

  const fetcherRef = React.useRef(fetcher);
  fetcherRef.current = fetcher;

  React.useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);

    fetcherRef
      .current()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        setInitial(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, nonce]);

  const reload = React.useCallback(() => setNonce((n) => n + 1), []);

  React.useEffect(() => {
    if (!pollMs || !enabled) return;
    const id = setInterval(reload, pollMs);
    return () => clearInterval(id);
  }, [pollMs, enabled, reload]);

  return { data, error, loading, initial, reload, setData };
}

/** Wraps a mutating call with pending/error state and a success callback. */
export function useAction<Args extends unknown[], R>(
  action: (...args: Args) => Promise<R>,
  options: { onSuccess?: (result: R) => void; onError?: (error: Error) => void } = {},
) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;

  const run = React.useCallback(
    async (...args: Args): Promise<R | undefined> => {
      setPending(true);
      setError(null);
      try {
        const result = await action(...args);
        optionsRef.current.onSuccess?.(result);
        return result;
      } catch (err) {
        const normalised = err instanceof Error ? err : new Error(String(err));
        setError(normalised);
        optionsRef.current.onError?.(normalised);
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [action],
  );

  return { run, pending, error };
}

/**
 * Live case updates over SSE.
 *
 * The server emits the same envelope for historical events and live ones, so a
 * refresh and a stream frame converge on the same state by construction.
 */
export function useCaseStream(
  streamUrl: string | null,
  handlers: {
    onEvent?: (event: Record<string, unknown>) => void;
    onDocumentStatus?: (status: Record<string, unknown>) => void;
  },
) {
  const [connected, setConnected] = React.useState(false);
  const handlersRef = React.useRef(handlers);
  handlersRef.current = handlers;

  React.useEffect(() => {
    if (!streamUrl || typeof window === "undefined") return;

    const source = new EventSource(streamUrl);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);

    const onCaseEvent = (e: MessageEvent) => {
      try {
        handlersRef.current.onEvent?.(JSON.parse(e.data));
      } catch {
        /* malformed frame — skip it rather than tear down the stream */
      }
    };
    const onDocStatus = (e: MessageEvent) => {
      try {
        handlersRef.current.onDocumentStatus?.(JSON.parse(e.data));
      } catch {
        /* ignore */
      }
    };

    source.addEventListener("case-event", onCaseEvent);
    source.addEventListener("document-status", onDocStatus);

    return () => {
      source.removeEventListener("case-event", onCaseEvent);
      source.removeEventListener("document-status", onDocStatus);
      source.close();
      setConnected(false);
    };
  }, [streamUrl]);

  return { connected };
}

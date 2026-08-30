"use client";

import * as React from "react";
import { api } from "@/lib/api";

/**
 * Load a stored original as an object URL, with credentials.
 *
 * The viewer used to point `<iframe src>` and `<img src>` directly at the API.
 * Browsers do not send Authorization headers on subresource loads, so those
 * requests were anonymous and the endpoint answered 401 — the original never
 * appeared. Appending the access token to the URL would have "fixed" that by
 * publishing a bearer credential into browser history, `Referer` headers and
 * every proxy log between here and the server.
 *
 * So the fetch happens in JavaScript, where the token stays in a header, and
 * the bytes are handed to the browser as a `blob:` URL instead.
 *
 * The revoke is the part that is easy to get wrong. An object URL pins its blob
 * in memory until explicitly released, so a viewer paging through documents
 * leaks the whole set. The cleanup below runs on unmount *and* whenever the
 * document changes, and guards against a resolved fetch writing state after
 * the effect has already been torn down.
 */
export function useDocumentBlob(documentId: string | null | undefined) {
  const [url, setUrl] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Error | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!documentId) {
      setUrl(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    setLoading(true);
    setError(null);

    api
      .documentBlob(documentId)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      // Release even if the fetch resolved after teardown — `objectUrl` is
      // assigned inside the promise, so this closure sees it either way.
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [documentId]);

  return { url, error, loading };
}

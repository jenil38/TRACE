"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/primitives/button";
import { ErrorState } from "@/components/feedback/states";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Phase 2: forward to the observability pipeline with the request id.
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-base p-6">
      <div className="w-full max-w-lg space-y-4">
        <ErrorState
          title="This view failed to load"
          description={
            error.message ||
            "An unexpected error occurred while rendering this page."
          }
          stillWorks="Your case data is unaffected. Navigation, the command palette and every other view remain available."
          traceId={error.digest ?? "req_local_render"}
          onRetry={reset}
        />
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="secondary">
            <Link href="/command-center">Back to Command Center</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

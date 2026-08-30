"use client";

import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/primitives/button";
import { EmptyState } from "@/components/feedback/states";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-base p-6">
      <div className="w-full max-w-md rounded-md border border-line-subtle bg-surface-2">
        <EmptyState
          icon={FileQuestion}
          title="That case does not exist"
          description="The case number may have been mistyped, or the case may have been closed and moved outside your retention window."
          action={
            <Button asChild size="sm" variant="primary">
              <Link href="/cases">Browse cases</Link>
            </Button>
          }
          secondaryAction={
            <Button asChild size="sm" variant="secondary">
              <Link href="/command-center">Command Center</Link>
            </Button>
          }
        />
      </div>
    </div>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { use } from "react";
import { FileQuestion } from "lucide-react";
import { CaseDataProvider, useCaseData } from "@/components/case/case-data";
import { WorkspaceShell } from "@/components/case/workspace-shell";
import { Button } from "@/components/primitives/button";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import { ApiError } from "@/lib/api";

export default function CaseLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = use(params);
  return (
    <CaseDataProvider caseId={caseId}>
      <CaseFrame>{children}</CaseFrame>
    </CaseDataProvider>
  );
}

function CaseFrame({ children }: { children: React.ReactNode }) {
  const { detail, initial, error, reload } = useCaseData();

  if (error) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-lg">
          {notFound ? (
            <div className="rounded-md border border-line-subtle bg-surface-2">
              <EmptyState
                icon={FileQuestion}
                title="That case does not exist"
                description="It may have been deleted, or it belongs to another organisation."
                action={
                  <Button asChild size="sm" variant="primary">
                    <Link href="/cases">Browse cases</Link>
                  </Button>
                }
              />
            </div>
          ) : (
            <ErrorState
              title="Could not load this case"
              description={error.message}
              traceId={error instanceof ApiError ? error.traceId : undefined}
              stillWorks="Navigation and other cases are unaffected."
              onRetry={reload}
            />
          )}
        </div>
      </div>
    );
  }

  if (initial || !detail) {
    return (
      <div className="space-y-3 p-4">
        <SkeletonRows rows={1} height="h-14" />
        <SkeletonRows rows={6} height="h-16" />
      </div>
    );
  }

  return <WorkspaceShell>{children}</WorkspaceShell>;
}

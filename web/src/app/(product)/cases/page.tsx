"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FolderPlus } from "lucide-react";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/primitives/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/primitives/dialog";
import { Field, Input } from "@/components/primitives/controls";
import { useToast } from "@/components/primitives/toast";
import { SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { CaseTable } from "@/components/cases/case-table";
import { ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useAction, useResource } from "@/hooks/use-resource";

export default function CasesPage() {
  const cases = useResource(() => api.listCases(), []);
  const can = useCan();
  const [open, setOpen] = React.useState(false);

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[100rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Portfolio"
          title="Cases"
          description={
            cases.data
              ? `${cases.data.length} open case${cases.data.length === 1 ? "" : "s"}. Risk and counts are computed from real evidence.`
              : "Loading the portfolio…"
          }
          actions={
            can("case:create") && (
              <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
                <FolderPlus />
                Create case
              </Button>
            )
          }
        />

        {cases.error ? (
          <ErrorState
            title="Could not load cases"
            description={cases.error.message}
            onRetry={cases.reload}
          />
        ) : cases.initial ? (
          <SkeletonRows rows={8} height="h-12" />
        ) : (
          <CaseTable cases={cases.data ?? []} title="All cases" showFilters />
        )}
      </div>

      <CreateCaseDialog open={open} onOpenChange={setOpen} onCreated={cases.reload} />
    </PageTransition>
  );
}

function CreateCaseDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = React.useState("");
  const [caseType, setCaseType] = React.useState("AUTO_CLAIM");
  const [claimValue, setClaimValue] = React.useState("0");
  const [claimant, setClaimant] = React.useState("");
  const [policyNumber, setPolicyNumber] = React.useState("");

  const create = useAction(
    () =>
      api.createCase({
        title,
        caseType,
        claimValue: Number(claimValue) || 0,
        claimant: claimant || undefined,
        policyNumber: policyNumber || undefined,
      }),
    {
      onSuccess: (created) => {
        toast({
          tone: "success",
          title: `${created?.caseNumber} opened`,
          description: "Upload evidence to start the ingestion pipeline.",
        });
        onOpenChange(false);
        onCreated();
        if (created) router.push(`/cases/${created.id}/documents`);
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Could not create case", description: e.message }),
    },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create case</DialogTitle>
          <DialogDescription>
            A case number is allocated automatically and the first ledger event is
            written with your identity.
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim().length >= 3) void create.run();
          }}
        >
          <Field label="Title" htmlFor="case-title" required>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Vehicle total-loss claim - Whitfield"
              required
              data-cursor-native="true"
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Case type" htmlFor="case-type">
              <select
                id="case-type"
                value={caseType}
                onChange={(e) => setCaseType(e.target.value)}
                className="h-8 w-full rounded-sm border border-line bg-surface-2 px-2 text-base text-ink"
                data-cursor-native="true"
              >
                {["AUTO_CLAIM", "PROPERTY_CLAIM", "LIABILITY", "MEDICAL_CLAIM", "TRAVEL_CLAIM", "FRAUD_REFERRAL"].map(
                  (t) => (
                    <option key={t} value={t}>
                      {t.replace("_", " ").toLowerCase()}
                    </option>
                  ),
                )}
              </select>
            </Field>
            <Field
              label="Claim value"
              htmlFor="claim-value"
              hint="Drives the financial risk component and the authority check."
            >
              <Input
                type="number"
                min="0"
                value={claimValue}
                onChange={(e) => setClaimValue(e.target.value)}
                mono
                data-cursor-native="true"
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Claimant" htmlFor="claimant">
              <Input
                value={claimant}
                onChange={(e) => setClaimant(e.target.value)}
                data-cursor-native="true"
              />
            </Field>
            <Field label="Policy number" htmlFor="policy">
              <Input
                value={policyNumber}
                onChange={(e) => setPolicyNumber(e.target.value)}
                mono
                data-cursor-native="true"
              />
            </Field>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={title.trim().length < 3 || create.pending}
            >
              {create.pending ? "Creating…" : "Create case"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

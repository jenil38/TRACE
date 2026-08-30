"use client";

import { use } from "react";
import { redirect } from "next/navigation";

export default function CaseIndexPage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = use(params);
  redirect(`/cases/${caseId}/evidence-map`);
}

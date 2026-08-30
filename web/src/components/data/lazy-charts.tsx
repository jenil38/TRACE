"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/primitives/controls";

const loading = () => <Skeleton className="h-full w-full rounded-sm" />;

export const ConfidenceAreaChart = dynamic(
  () => import("./charts").then((m) => m.ConfidenceAreaChart),
  { ssr: false, loading },
);

export const ThroughputBarChart = dynamic(
  () => import("./charts").then((m) => m.ThroughputBarChart),
  { ssr: false, loading },
);

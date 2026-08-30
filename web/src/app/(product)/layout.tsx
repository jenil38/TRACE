"use client";

import { RequireAuth } from "@/lib/auth";
import { AppRail } from "@/components/layout/app-rail";
import { AppTopbar } from "@/components/layout/app-topbar";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { FieldCanvas } from "@/components/field/field-canvas";

/**
 * Product chrome. Client-side now that the session lives in a bearer token:
 * `RequireAuth` resolves the principal before any protected view renders, so a
 * page never flashes content and then redirects.
 */
export default function ProductLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RequireAuth>
      {/* The environment. One WebGL context for the whole product, mounted
          here so it persists across route changes instead of tearing down and
          rebuilding on every navigation. Intensity is held low: this is the
          room the work happens in, not the work. */}
      <FieldCanvas intensity={0.7} webgl={false} />

      <div className="relative z-10 flex h-dvh overflow-hidden">
        <AppRail />
        <div className="flex min-w-0 flex-1 flex-col">
          <AppTopbar />
          <main id="main" className="min-h-0 flex-1 overflow-hidden pb-14 md:pb-0">
            {children}
          </main>
        </div>
        <MobileTabBar />
      </div>
    </RequireAuth>
  );
}

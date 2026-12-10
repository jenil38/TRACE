"use client";

import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { RequireAuth } from "@/lib/auth";
import { AppConsole, ContextStrip } from "@/components/layout/app-console";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { FieldCanvas } from "@/components/field/field-canvas";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * Product chrome. Client-side now that the session lives in a bearer token:
 * `RequireAuth` resolves the principal before any protected view renders, so a
 * page never flashes content and then redirects.
 *
 * The shell is a single horizontal stack: console, optional context strip, and
 * then the work, which gets the full width of the viewport. The previous shell
 * spent 240px on a permanent vertical rail; see `app-console.tsx` for why that
 * width belongs to the case instead.
 */
export default function ProductLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const reduced = usePrefersReducedMotion();

  // Keyed on the top-level section, never the full path. Keying on the path
  // would remount the subtree on every navigation, and inside a case that
  // means every tab switch tears down the workspace shell and refetches the
  // case - a transition that costs a network round trip is not a smoother
  // one. At section granularity the shell survives tab switches, and the
  // liquid tab indicator carries that motion instead.
  const section = `/${pathname.split("/")[1] ?? ""}`;

  return (
    <RequireAuth>
      {/* The environment. One WebGL context for the whole product, mounted
          here so it persists across route changes instead of tearing down and
          rebuilding on every navigation. Intensity is held low: this is the
          room the work happens in, not the work. */}
      <FieldCanvas intensity={0.7} webgl={false} />

      <div className="relative z-10 flex h-dvh flex-col overflow-hidden">
        <AppConsole />
        <ContextStrip />
        <main id="main" className="min-h-0 flex-1 overflow-hidden pb-14 md:pb-0">
          <motion.div
            key={section}
            initial={reduced ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 0.84, 0.24, 1] }}
            className="h-full"
          >
            {children}
          </motion.div>
        </main>
        <MobileTabBar />
      </div>
    </RequireAuth>
  );
}

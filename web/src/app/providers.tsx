"use client";

import * as React from "react";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/lib/auth";
import { MotionConfigProvider } from "@/components/motion/primitives";
import { CommandProvider } from "@/components/command/command-palette";
import { CursorProvider } from "@/components/cursor/custom-cursor";
import { TooltipProvider } from "@/components/primitives/tooltip";
import { ToastProvider } from "@/components/primitives/toast";
import { usePersistedState } from "@/hooks";

const DensityContext = React.createContext<{
  density: "compact" | "default";
  setDensity: (d: "compact" | "default") => void;
} | null>(null);

export function useDensity() {
  const ctx = React.useContext(DensityContext);
  if (!ctx) throw new Error("useDensity must be used inside <Providers>");
  return ctx;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [density, setDensity] = usePersistedState<"compact" | "default">(
    "eci.density",
    "default",
  );

  React.useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  const densityValue = React.useMemo(
    () => ({ density, setDensity }),
    [density, setDensity],
  );

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      <MotionConfigProvider>
        <TooltipProvider>
          <ToastProvider>
            <DensityContext.Provider value={densityValue}>
              <AuthProvider>
                <CommandProvider>
                  <CursorProvider>{children}</CursorProvider>
                </CommandProvider>
              </AuthProvider>
            </DensityContext.Provider>
          </ToastProvider>
        </TooltipProvider>
      </MotionConfigProvider>
    </ThemeProvider>
  );
}

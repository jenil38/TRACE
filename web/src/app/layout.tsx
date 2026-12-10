import type { Metadata, Viewport } from "next";
import { Archivo, Instrument_Serif, JetBrains_Mono } from "next/font/google";
import { Providers } from "./providers";
import "./globals.css";
import { BRAND } from "@/lib/brand";

/**
 * Type system: three voices, deliberately from different worlds.
 *
 * The previous system ran one neutral grotesque across display and UI, on the
 * theory that a second typeface would make the product look like a magazine.
 * The result was a page with nothing to say typographically: every line, from
 * the hero promise to a row of metadata, spoke in the same register.
 *
 * Here the registers are separated. `Archivo` is the instrument - slightly
 * narrow, even colour, holds up at 11px in a dense table. `Instrument Serif`
 * is the voice, used only at display sizes, where its high contrast and sharp
 * bracketed serifs do the work the old system was trying to get from tight
 * tracking. `JetBrains Mono` carries anything the machine produced: case
 * numbers, confidences, timestamps, the ledger.
 *
 * The serif ships a single weight on purpose. See `font-synthesis-weight: none`
 * in globals.css - a faux-bolded editorial face is worse than no serif at all.
 */
const sans = Archivo({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-mono",
  display: "swap",
});

const display = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: `${BRAND.name} - ${BRAND.tagline}`,
    template: `%s · ${BRAND.name}`,
  },
  description: `${BRAND.promise} ${BRAND.summary}`,
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0C111E" },
    { media: "(prefers-color-scheme: light)", color: "#F0E8D6" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${sans.variable} ${mono.variable} ${display.variable}`}
      suppressHydrationWarning
    >
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-sm focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-contrast"
        >
          Skip to main content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

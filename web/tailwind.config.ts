import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

/**
 * OBSIDIAN design system - Tailwind is the *application* layer for tokens.
 * Colour truth lives in CSS custom properties (see globals.css) as HSL channel
 * triplets, so every utility can compose with alpha: bg-surface-2/60.
 */
const withAlpha = (v: string) => `hsl(var(${v}) / <alpha-value>)`;

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        base: withAlpha("--bg-base"),
        sunken: withAlpha("--bg-sunken"),
        surface: {
          1: withAlpha("--surface-1"),
          2: withAlpha("--surface-2"),
          3: withAlpha("--surface-3"),
          4: withAlpha("--surface-4"),
        },
        line: {
          subtle: withAlpha("--line-subtle"),
          DEFAULT: withAlpha("--line"),
          strong: withAlpha("--line-strong"),
        },
        ink: {
          DEFAULT: withAlpha("--text-primary"),
          secondary: withAlpha("--text-secondary"),
          tertiary: withAlpha("--text-tertiary"),
          disabled: withAlpha("--text-disabled"),
        },
        accent: {
          DEFAULT: withAlpha("--accent"),
          hover: withAlpha("--accent-hover"),
          muted: withAlpha("--accent-muted"),
          contrast: withAlpha("--accent-contrast"),
        },
        status: {
          critical: withAlpha("--status-critical"),
          high: withAlpha("--status-high"),
          elevated: withAlpha("--status-elevated"),
          guarded: withAlpha("--status-guarded"),
          stable: withAlpha("--status-stable"),
          neutral: withAlpha("--status-neutral"),
          info: withAlpha("--status-info"),
        },
        signal: {
          warm: withAlpha("--signal-warm"),
          caution: withAlpha("--signal-caution"),
        },
        field: withAlpha("--field"),
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
        display: ["var(--font-display)", "var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      fontSize: {
        "2xs": ["0.625rem", { lineHeight: "0.875rem", letterSpacing: "0.08em" }],
        xs: ["0.719rem", { lineHeight: "1rem" }],
        sm: ["0.813rem", { lineHeight: "1.25rem" }],
        base: ["0.875rem", { lineHeight: "1.375rem" }],
        md: ["1rem", { lineHeight: "1.5rem" }],
        lg: ["1.188rem", { lineHeight: "1.75rem" }],
        xl: ["1.438rem", { lineHeight: "2rem" }],
        "2xl": ["1.75rem", { lineHeight: "2.25rem", letterSpacing: "-0.011em" }],
        "3xl": ["2.375rem", { lineHeight: "2.75rem", letterSpacing: "-0.015em" }],
        "4xl": ["3.25rem", { lineHeight: "3.5rem", letterSpacing: "-0.019em" }],
        "5xl": ["4.5rem", { lineHeight: "4.625rem", letterSpacing: "-0.022em" }],
      },
      borderRadius: {
        xs: "var(--radius-xs)",
        sm: "var(--radius-sm)",
        md: "var(--radius-md)",
        lg: "var(--radius-lg)",
        xl: "var(--radius-xl)",
      },
      boxShadow: {
        e1: "var(--shadow-e1)",
        e2: "var(--shadow-e2)",
        e3: "var(--shadow-e3)",
        e4: "var(--shadow-e4)",
        glow: "var(--glow-accent)",
        "glow-warm": "var(--glow-warm)",
        "inset-hairline": "inset 0 1px 0 0 hsl(var(--line-subtle) / 0.6)",
        edge: "var(--edge-luminous)",
        // Raised surfaces get the lit top edge *and* their drop shadow. Both in
        // one token so a component can never take the shadow and forget the edge.
        "lift-1": "var(--edge-luminous), var(--shadow-e1)",
        "lift-2": "var(--edge-luminous), var(--shadow-e2)",
        "lift-3": "var(--edge-luminous-strong), var(--shadow-e3)",
        "lift-4": "var(--edge-luminous-strong), var(--shadow-e4)",
      },
      transitionTimingFunction: {
        out: "var(--ease-out)",
        "in-out": "var(--ease-in-out)",
        in: "var(--ease-in)",
        precise: "var(--ease-precise)",
      },
      transitionDuration: {
        instant: "80ms",
        fast: "140ms",
        base: "220ms",
        slow: "380ms",
        deliberate: "620ms",
      },
      spacing: {
        rail: "var(--rail-w)",
        "rail-collapsed": "3.5rem",
        intel: "var(--intel-w)",
        topbar: "3.25rem",
        "case-header": "3.75rem",
      },
      backgroundImage: {
        grid: "var(--pattern-grid)",
        "grid-fine": "var(--pattern-grid-fine)",
        scanline: "var(--pattern-scanline)",
      },
      keyframes: {
        shimmer: {
          "0%": { transform: "translateX(-120%)" },
          "100%": { transform: "translateX(120%)" },
        },
        "pulse-ring": {
          "0%": { transform: "scale(0.92)", opacity: "0.7" },
          "70%": { transform: "scale(1.6)", opacity: "0" },
          "100%": { transform: "scale(1.6)", opacity: "0" },
        },
        "flow-dash": {
          to: { strokeDashoffset: "-24" },
        },
        caret: {
          "0%, 45%": { opacity: "1" },
          "50%, 95%": { opacity: "0.15" },
        },
        "reveal-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        shimmer: "shimmer 1.6s linear infinite",
        "pulse-ring": "pulse-ring 2.4s var(--ease-out) infinite",
        "flow-dash": "flow-dash 1.2s linear infinite",
        caret: "caret 1.1s steps(1) infinite",
        "reveal-up": "reveal-up 380ms var(--ease-out) both",
      },
    },
  },
  plugins: [animate],
};

export default config;
